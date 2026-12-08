import { and, eq, isNull } from 'drizzle-orm'

import { getDatabase } from '../index'
import {
  auditEvents,
  authSessions,
  collections,
  compositionDrafts,
  favorites,
  generatedRuns,
  runFeedback,
  users,
  workspaceMemberships,
  workspaces,
} from '../schema'

type Database = ReturnType<typeof getDatabase>

export class DrizzlePersonalDataStore {
  constructor(private readonly database: Database = getDatabase()) {}

  async authenticationRecord(userId: string) {
    const [row] = await this.database
      .select({
        passwordHash: users.passwordHash,
        instanceRole: users.instanceRole,
      })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1)
    return row ?? null
  }

  async exportForUser(userId: string) {
    const [profile] = await this.database
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        instanceRole: users.instanceRole,
        status: users.status,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .limit(1)
    if (!profile) return null
    const [memberships, favoriteRows, collectionRows, drafts, runs, feedback] =
      await Promise.all([
        this.database
          .select({
            workspaceId: workspaceMemberships.workspaceId,
            workspaceName: workspaces.name,
            role: workspaceMemberships.role,
            createdAt: workspaceMemberships.createdAt,
          })
          .from(workspaceMemberships)
          .innerJoin(
            workspaces,
            eq(workspaces.id, workspaceMemberships.workspaceId),
          )
          .where(eq(workspaceMemberships.userId, userId)),
        this.database
          .select()
          .from(favorites)
          .where(eq(favorites.userId, userId)),
        this.database
          .select({
            id: collections.id,
            workspaceId: collections.workspaceId,
            name: collections.name,
            description: collections.description,
            createdAt: collections.createdAt,
            updatedAt: collections.updatedAt,
          })
          .from(collections)
          .where(eq(collections.createdBy, userId)),
        this.database
          .select()
          .from(compositionDrafts)
          .where(eq(compositionDrafts.createdBy, userId)),
        this.database
          .select()
          .from(generatedRuns)
          .where(eq(generatedRuns.generatedBy, userId)),
        this.database
          .select()
          .from(runFeedback)
          .where(eq(runFeedback.userId, userId)),
      ])
    return {
      schemaVersion: 'devrunbook.personal-data/v1',
      exportedAt: new Date().toISOString(),
      profile,
      memberships,
      favorites: favoriteRows,
      collections: collectionRows,
      compositionDrafts: drafts,
      generatedRuns: runs,
      runFeedback: feedback,
    }
  }

  async anonymizeUser(input: {
    readonly userId: string
    readonly requestId: string
    readonly now?: Date
  }): Promise<boolean> {
    const now = input.now ?? new Date()
    return this.database.transaction(async (transaction) => {
      const [user] = await transaction
        .select({ instanceRole: users.instanceRole })
        .from(users)
        .where(and(eq(users.id, input.userId), isNull(users.deletedAt)))
        .limit(1)
        .for('update')
      if (!user || user.instanceRole === 'instance_owner') return false
      await transaction
        .delete(favorites)
        .where(eq(favorites.userId, input.userId))
      await transaction
        .delete(runFeedback)
        .where(eq(runFeedback.userId, input.userId))
      await transaction
        .update(authSessions)
        .set({ revokedAt: now })
        .where(
          and(
            eq(authSessions.userId, input.userId),
            isNull(authSessions.revokedAt),
          ),
        )
      const rows = await transaction
        .update(users)
        .set({
          email: `deleted-${input.userId}@deleted.invalid`,
          displayName: 'Deleted user',
          passwordHash: `deleted:${crypto.randomUUID()}`,
          emailVerified: false,
          image: null,
          status: 'pending_deletion',
          deletedAt: now,
          updatedAt: now,
        })
        .where(and(eq(users.id, input.userId), isNull(users.deletedAt)))
        .returning({ id: users.id })
      if (rows.length !== 1) return false
      await transaction.insert(auditEvents).values({
        actorUserId: input.userId,
        workspaceId: null,
        action: 'user.personal_data.deleted',
        resourceType: 'user',
        resourceId: input.userId,
        requestId: input.requestId,
        outcome: 'success',
        metadataJson: { mode: 'identity_anonymization' },
      })
      return true
    })
  }
}
