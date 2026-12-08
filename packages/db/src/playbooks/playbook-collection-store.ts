import type {
  PlaybookCollection,
  PlaybookCollectionStore,
} from '@devrunbook/application'
import { and, asc, eq, or, sql } from 'drizzle-orm'

import { getDatabase } from '../index'
import { auditEvents, collectionItems, collections, playbooks } from '../schema'

type Database = ReturnType<typeof getDatabase>

export function isOwnerNameConflict(error: unknown): boolean {
  let candidate = error
  for (let depth = 0; depth < 4; depth += 1) {
    if (candidate === null || typeof candidate !== 'object') return false
    if (
      'code' in candidate &&
      candidate.code === '23505' &&
      'constraint_name' in candidate &&
      candidate.constraint_name === 'collections_owner_name_uq'
    ) {
      return true
    }
    candidate = 'cause' in candidate ? candidate.cause : undefined
  }
  return false
}

function collectionProjection() {
  return {
    id: collections.id,
    name: collections.name,
    description: collections.description,
    itemCount: sql<number>`count(${collectionItems.playbookId})::int`,
    playbookIds: sql<
      string[]
    >`coalesce(array_agg(${collectionItems.playbookId} order by ${collectionItems.position}, ${collectionItems.addedAt}, ${collectionItems.playbookId}) filter (where ${collectionItems.playbookId} is not null), '{}'::uuid[])`,
    createdAt: collections.createdAt,
    updatedAt: collections.updatedAt,
  }
}

export function buildOwnedCollectionsQuery(
  database: Pick<Database, 'select'>,
  input: { readonly workspaceId: string; readonly createdBy: string },
) {
  return database
    .select(collectionProjection())
    .from(collections)
    .leftJoin(collectionItems, eq(collectionItems.collectionId, collections.id))
    .where(
      and(
        eq(collections.workspaceId, input.workspaceId),
        eq(collections.createdBy, input.createdBy),
      ),
    )
    .groupBy(collections.id)
    .orderBy(asc(collections.name), asc(collections.id))
}

export function buildAccessibleCollectionTargetQuery(
  database: Pick<Database, 'select'>,
  input: {
    readonly workspaceId: string
    readonly createdBy: string
    readonly collectionId: string
    readonly playbookId: string
  },
) {
  return database
    .select({ collectionId: collections.id })
    .from(collections)
    .innerJoin(
      playbooks,
      and(
        eq(playbooks.id, input.playbookId),
        or(
          eq(playbooks.sourceType, 'built_in'),
          eq(playbooks.workspaceId, input.workspaceId),
        ),
      ),
    )
    .where(
      and(
        eq(collections.id, input.collectionId),
        eq(collections.workspaceId, input.workspaceId),
        eq(collections.createdBy, input.createdBy),
      ),
    )
    .limit(1)
}

export class DrizzlePlaybookCollectionStore implements PlaybookCollectionStore {
  constructor(private readonly database: Database = getDatabase()) {}

  async list(input: {
    readonly workspaceId: string
    readonly createdBy: string
  }): Promise<readonly PlaybookCollection[]> {
    return buildOwnedCollectionsQuery(this.database, input)
  }

  async create(input: {
    readonly workspaceId: string
    readonly createdBy: string
    readonly name: string
    readonly description: string
  }): Promise<PlaybookCollection | 'duplicate'> {
    try {
      return await this.database.transaction(async (transaction) => {
        const [created] = await transaction
          .insert(collections)
          .values(input)
          .returning()
        if (!created) throw new Error('Collection insert returned no row')
        await transaction.insert(auditEvents).values({
          actorUserId: input.createdBy,
          workspaceId: input.workspaceId,
          action: 'collection.created',
          resourceType: 'collection',
          resourceId: created.id,
          outcome: 'success',
          metadataJson: {},
        })
        return {
          id: created.id,
          name: created.name,
          description: created.description,
          itemCount: 0,
          playbookIds: [],
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
        }
      })
    } catch (error) {
      if (isOwnerNameConflict(error)) return 'duplicate'
      throw error
    }
  }

  async mutateItem(input: {
    readonly workspaceId: string
    readonly createdBy: string
    readonly collectionId: string
    readonly playbookId: string
    readonly mutation: 'add' | 'remove'
  }): Promise<boolean> {
    return this.database.transaction(async (transaction) => {
      const [target] = await buildAccessibleCollectionTargetQuery(
        transaction,
        input,
      )
      if (!target) return false

      const changed =
        input.mutation === 'add'
          ? await transaction
              .insert(collectionItems)
              .values({
                collectionId: input.collectionId,
                playbookId: input.playbookId,
              })
              .onConflictDoNothing()
              .returning({ playbookId: collectionItems.playbookId })
          : await transaction
              .delete(collectionItems)
              .where(
                and(
                  eq(collectionItems.collectionId, input.collectionId),
                  eq(collectionItems.playbookId, input.playbookId),
                ),
              )
              .returning({ playbookId: collectionItems.playbookId })

      if (changed.length > 0) {
        await transaction.insert(auditEvents).values({
          actorUserId: input.createdBy,
          workspaceId: input.workspaceId,
          action: `collection.item.${input.mutation === 'add' ? 'added' : 'removed'}`,
          resourceType: 'collection',
          resourceId: input.collectionId,
          outcome: 'success',
          metadataJson: { playbookId: input.playbookId },
        })
      }
      return true
    })
  }
}
