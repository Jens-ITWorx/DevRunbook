import {
  formatStrongProfileEtag,
  type AppendRepositoryProfileRevisionStoreRequest,
  type AppendRepositoryProfileRevisionStoreResult,
  type CreateManualRepositoryStoreRequest,
  type RepositoryListQuery,
  type RepositoryPage,
  type RepositoryProfileDraft,
  type RepositoryProfileRevision,
  type RepositoryStore,
  type RepositorySummary,
} from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import {
  applyRepositoryProfileServerMetadata,
  digestRepositoryProfile,
  type RepositoryProfile,
  validateRepositoryProfile,
} from '@devrunbook/repository-intel'
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'

import { getDatabase } from '../index'
import { repositories, repositoryProfileRevisions } from '../schema'

type Database = ReturnType<typeof getDatabase>
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type RepositoryRow = typeof repositories.$inferSelect
type RevisionRow = typeof repositoryProfileRevisions.$inferSelect

interface RepositoryCursor {
  readonly updatedAt: string
  readonly id: string
}

interface LockedRepository {
  readonly id: string
  readonly archived: boolean
}

export interface RepositoryProfileTransaction {
  insertManualIdentity(
    request: CreateManualRepositoryStoreRequest,
  ): Promise<RepositoryRow>
  insertRevision(input: {
    readonly repositoryId: string
    readonly revisionNumber: number
    readonly profile: RepositoryProfile
    readonly createdBy: string
  }): Promise<RepositoryProfileRevision>
  lockIdentityForWorkspace(
    workspaceId: string,
    repositoryId: string,
  ): Promise<LockedRepository | null>
  findCurrentRevision(
    workspaceId: string,
    repositoryId: string,
  ): Promise<RepositoryProfileRevision | null>
  updateIdentityFromProfile(
    workspaceId: string,
    repositoryId: string,
    profile: RepositoryProfile,
    updatedAt: Date,
  ): Promise<void>
}

export interface RepositoryProfileTransactionRunner {
  run<T>(
    work: (transaction: RepositoryProfileTransaction) => Promise<T>,
  ): Promise<T>
}

function invalidCursor(): never {
  throw new DomainError(
    'repository_cursor_invalid',
    'Repository cursor is invalid',
  )
}

export function encodeRepositoryCursor(cursor: RepositoryCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

export function decodeRepositoryCursor(value: string): RepositoryCursor {
  if (value.length === 0 || value.length > 512) invalidCursor()
  try {
    const decoded = JSON.parse(
      Buffer.from(value, 'base64url').toString('utf8'),
    ) as unknown
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      Object.keys(decoded).length !== 2 ||
      !('updatedAt' in decoded) ||
      !('id' in decoded) ||
      typeof decoded.updatedAt !== 'string' ||
      Number.isNaN(Date.parse(decoded.updatedAt)) ||
      typeof decoded.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
        decoded.id,
      )
    ) {
      invalidCursor()
    }
    return {
      updatedAt: new Date(decoded.updatedAt).toISOString(),
      id: decoded.id,
    }
  } catch (error) {
    if (error instanceof DomainError) throw error
    invalidCursor()
  }
}

function boundedLimit(value: number | undefined): number {
  const limit = value ?? 50
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new DomainError(
      'repository_list_limit_invalid',
      'Repository list limit must be between 1 and 100',
    )
  }
  return limit
}

const summaryRepositories = alias(repositories, 'summary_repositories')

const currentRevisionExpression = sql<number | null>`(
  select max("repository_profile_revisions"."revision_number")
  from "repository_profile_revisions"
  where "repository_profile_revisions"."repository_id" = "summary_repositories"."id"
)`

const latestSnapshotExpression = sql<Date | null>`(
  select max("repository_snapshots"."captured_at")
  from "repository_snapshots"
  where "repository_snapshots"."repository_id" = "summary_repositories"."id"
)`

function summarySelection() {
  return {
    id: summaryRepositories.id,
    displayName: summaryRepositories.displayName,
    sourceType: summaryRepositories.sourceType,
    defaultBranch: summaryRepositories.defaultBranch,
    archived: summaryRepositories.archived,
    currentProfileRevision: currentRevisionExpression,
    lastSnapshotAt: latestSnapshotExpression,
    createdAt: summaryRepositories.createdAt,
    updatedAt: summaryRepositories.updatedAt,
  }
}

function cursorPredicate(cursor: RepositoryCursor): SQL {
  const updatedAt = new Date(cursor.updatedAt)
  return or(
    lt(summaryRepositories.updatedAt, updatedAt),
    and(
      eq(summaryRepositories.updatedAt, updatedAt),
      gt(summaryRepositories.id, cursor.id),
    ),
  )!
}

export function buildRepositoryListQuery(
  database: Database,
  workspaceId: string,
  query: RepositoryListQuery,
) {
  const limit = boundedLimit(query.limit)
  const predicates: SQL[] = [
    eq(summaryRepositories.workspaceId, workspaceId),
    eq(summaryRepositories.archived, query.archived ?? false),
  ]
  if (query.source)
    predicates.push(eq(summaryRepositories.sourceType, query.source))
  if (query.q)
    predicates.push(ilike(summaryRepositories.displayName, `%${query.q}%`))
  if (query.cursor)
    predicates.push(cursorPredicate(decodeRepositoryCursor(query.cursor)))
  return database
    .select(summarySelection())
    .from(summaryRepositories)
    .where(and(...predicates))
    .orderBy(desc(summaryRepositories.updatedAt), asc(summaryRepositories.id))
    .limit(limit + 1)
}

export function buildRepositorySummaryQuery(
  database: Database,
  workspaceId: string,
  repositoryId: string,
) {
  return database
    .select(summarySelection())
    .from(summaryRepositories)
    .where(
      and(
        eq(summaryRepositories.workspaceId, workspaceId),
        eq(summaryRepositories.id, repositoryId),
      ),
    )
    .limit(1)
}

export function mapRepositorySummaryRow(row: {
  id: string
  displayName: string
  sourceType: string
  defaultBranch: string | null
  archived: boolean
  currentProfileRevision: number | null
  lastSnapshotAt: Date | string | null
  createdAt: Date
  updatedAt: Date
}): RepositorySummary {
  return {
    id: row.id,
    displayName: row.displayName,
    sourceType: row.sourceType as RepositorySummary['sourceType'],
    defaultBranch: row.defaultBranch,
    archived: row.archived,
    currentProfileRevision: row.currentProfileRevision,
    lastSnapshotAt:
      row.lastSnapshotAt === null
        ? null
        : new Date(row.lastSnapshotAt).toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function mapRevision(row: RevisionRow): RepositoryProfileRevision {
  const validation = validateRepositoryProfile(row.profileJson)
  if (
    !validation.valid ||
    validation.contentDigest !== row.contentDigest ||
    validation.profile.metadata.contentDigest !== row.contentDigest ||
    validation.profile.metadata.revision !== row.revisionNumber
  ) {
    throw new Error(
      'Stored repository profile revision failed integrity validation',
    )
  }
  return {
    id: row.id,
    repositoryId: row.repositoryId,
    revisionNumber: row.revisionNumber,
    profile: validation.profile,
    contentDigest: row.contentDigest,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  }
}

function draftAtRevision(
  draft: RepositoryProfileDraft,
  revision: number,
): RepositoryProfile {
  return {
    ...draft,
    metadata: { ...draft.metadata, revision },
  }
}

class DrizzleRepositoryProfileTransaction implements RepositoryProfileTransaction {
  constructor(private readonly transaction: Transaction) {}

  async insertManualIdentity(
    request: CreateManualRepositoryStoreRequest,
  ): Promise<RepositoryRow> {
    const [row] = await this.transaction
      .insert(repositories)
      .values({
        workspaceId: request.workspaceId,
        displayName: request.displayName,
        sourceType: 'manual',
        defaultBranch: request.defaultBranch,
      })
      .returning()
    if (!row) throw new Error('Repository insert did not return a row')
    return row
  }

  async insertRevision(input: {
    repositoryId: string
    revisionNumber: number
    profile: RepositoryProfile
    createdBy: string
  }): Promise<RepositoryProfileRevision> {
    const validation = validateRepositoryProfile(input.profile)
    const digest = input.profile.metadata.contentDigest
    if (
      !validation.valid ||
      !digest ||
      validation.contentDigest !== digest ||
      input.profile.metadata.revision !== input.revisionNumber
    ) {
      throw new Error(
        'Repository profile failed integrity validation before insert',
      )
    }
    const [row] = await this.transaction
      .insert(repositoryProfileRevisions)
      .values({
        repositoryId: input.repositoryId,
        revisionNumber: input.revisionNumber,
        profileJson: input.profile,
        contentDigest: digest,
        createdBy: input.createdBy,
      })
      .returning()
    if (!row)
      throw new Error('Repository profile revision insert did not return a row')
    return mapRevision(row)
  }

  async lockIdentityForWorkspace(
    workspaceId: string,
    repositoryId: string,
  ): Promise<LockedRepository | null> {
    const [row] = await this.transaction
      .select({ id: repositories.id, archived: repositories.archived })
      .from(repositories)
      .where(
        and(
          eq(repositories.workspaceId, workspaceId),
          eq(repositories.id, repositoryId),
        ),
      )
      .limit(1)
      .for('update')
    return row ?? null
  }

  async findCurrentRevision(
    workspaceId: string,
    repositoryId: string,
  ): Promise<RepositoryProfileRevision | null> {
    const [row] = await this.transaction
      .select({ revision: repositoryProfileRevisions })
      .from(repositories)
      .innerJoin(
        repositoryProfileRevisions,
        eq(repositoryProfileRevisions.repositoryId, repositories.id),
      )
      .where(
        and(
          eq(repositories.workspaceId, workspaceId),
          eq(repositories.id, repositoryId),
        ),
      )
      .orderBy(desc(repositoryProfileRevisions.revisionNumber))
      .limit(1)
    return row ? mapRevision(row.revision) : null
  }

  async updateIdentityFromProfile(
    workspaceId: string,
    repositoryId: string,
    profile: RepositoryProfile,
    updatedAt: Date,
  ): Promise<void> {
    await this.transaction
      .update(repositories)
      .set({
        displayName: profile.metadata.name,
        defaultBranch: profile.spec.defaultBranch ?? null,
        updatedAt,
      })
      .where(
        and(
          eq(repositories.workspaceId, workspaceId),
          eq(repositories.id, repositoryId),
        ),
      )
  }
}

export class DrizzleRepositoryProfileTransactionRunner implements RepositoryProfileTransactionRunner {
  constructor(private readonly database: Database = getDatabase()) {}

  run<T>(
    work: (transaction: RepositoryProfileTransaction) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction((transaction) =>
      work(new DrizzleRepositoryProfileTransaction(transaction)),
    )
  }
}

export class DrizzleRepositoryStore implements RepositoryStore {
  constructor(
    private readonly database: Database = getDatabase(),
    private readonly runner: RepositoryProfileTransactionRunner = new DrizzleRepositoryProfileTransactionRunner(
      database,
    ),
    private readonly now: () => Date = () => new Date(),
  ) {}

  async listForWorkspace(
    workspaceId: string,
    query: RepositoryListQuery,
  ): Promise<RepositoryPage> {
    const limit = boundedLimit(query.limit)
    const rows = await buildRepositoryListQuery(
      this.database,
      workspaceId,
      query,
    )
    const items = rows.slice(0, limit).map(mapRepositorySummaryRow)
    const last = rows.length > limit ? rows[limit - 1] : undefined
    return {
      items,
      nextCursor: last
        ? encodeRepositoryCursor({
            updatedAt: last.updatedAt.toISOString(),
            id: last.id,
          })
        : null,
    }
  }

  async findByIdForWorkspace(
    workspaceId: string,
    repositoryId: string,
  ): Promise<RepositorySummary | null> {
    const [row] = await buildRepositorySummaryQuery(
      this.database,
      workspaceId,
      repositoryId,
    )
    return row ? mapRepositorySummaryRow(row) : null
  }

  async findCurrentProfileForWorkspace(
    workspaceId: string,
    repositoryId: string,
  ): Promise<RepositoryProfileRevision | null> {
    const [row] = await this.database
      .select({ revision: repositoryProfileRevisions })
      .from(repositories)
      .innerJoin(
        repositoryProfileRevisions,
        eq(repositoryProfileRevisions.repositoryId, repositories.id),
      )
      .where(
        and(
          eq(repositories.workspaceId, workspaceId),
          eq(repositories.id, repositoryId),
        ),
      )
      .orderBy(desc(repositoryProfileRevisions.revisionNumber))
      .limit(1)
    return row ? mapRevision(row.revision) : null
  }

  createManualWithInitialProfile(request: CreateManualRepositoryStoreRequest) {
    if (
      request.initialProfile.metadata.revision !== 1 ||
      !request.initialProfile.metadata.contentDigest ||
      request.initialProfile.metadata.contentDigest !==
        digestRepositoryProfile(request.initialProfile)
    ) {
      throw new DomainError(
        'repository_profile_invalid',
        'Initial repository profile requires server metadata for revision 1',
      )
    }
    return this.runner.run(async (transaction) => {
      const row = await transaction.insertManualIdentity(request)
      const revision = await transaction.insertRevision({
        repositoryId: row.id,
        revisionNumber: 1,
        profile: request.initialProfile,
        createdBy: request.createdBy,
      })
      return {
        repository: mapRepositorySummaryRow({
          ...row,
          currentProfileRevision: 1,
          lastSnapshotAt: null,
        }),
        revision,
      }
    })
  }

  appendImmutableRevision(
    request: AppendRepositoryProfileRevisionStoreRequest,
  ): Promise<AppendRepositoryProfileRevisionStoreResult | null> {
    return this.runner.run(async (transaction) => {
      const identity = await transaction.lockIdentityForWorkspace(
        request.workspaceId,
        request.repositoryId,
      )
      if (!identity || identity.archived) return null
      const current = await transaction.findCurrentRevision(
        request.workspaceId,
        identity.id,
      )
      if (!current)
        throw new Error('Repository identity has no profile revision')
      if (
        current.revisionNumber !== request.expected.revision ||
        current.contentDigest !== request.expected.contentDigest
      ) {
        throw new DomainError(
          'repository_profile_conflict',
          'Repository profile changed since it was read',
          {
            currentRevision: current.revisionNumber,
            currentEtag: formatStrongProfileEtag(
              current.revisionNumber,
              current.contentDigest,
            ),
            recovery: 'reload-and-review',
          },
        )
      }

      const sameRevisionCandidate = applyRepositoryProfileServerMetadata(
        draftAtRevision(request.validatedDraft, current.revisionNumber),
        current.revisionNumber,
      )
      if (
        sameRevisionCandidate.metadata.contentDigest === current.contentDigest
      ) {
        return { revision: current, created: false }
      }

      const revisionNumber = current.revisionNumber + 1
      const profile = applyRepositoryProfileServerMetadata(
        draftAtRevision(request.validatedDraft, revisionNumber),
        revisionNumber,
      )
      const revision = await transaction.insertRevision({
        repositoryId: identity.id,
        revisionNumber,
        profile,
        createdBy: request.createdBy,
      })
      await transaction.updateIdentityFromProfile(
        request.workspaceId,
        identity.id,
        profile,
        this.now(),
      )
      return { revision, created: true }
    })
  }
}
