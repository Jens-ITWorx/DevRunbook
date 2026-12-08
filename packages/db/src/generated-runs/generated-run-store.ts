import {
  computeRenderDigest,
  type GeneratedRun,
  type GeneratedRunHistoryQuery,
  type GeneratedRunHistoryReader,
  type GeneratedRunPage,
  type GeneratedRunStore,
  type GeneratedRunReader,
  type StoreGeneratedRunResult,
} from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import { validateRepositoryProfile } from '@devrunbook/repository-intel'
import { isDeepStrictEqual } from 'node:util'
import { and, asc, desc, eq, gt, lt, or, sql, type SQL } from 'drizzle-orm'

import { getDatabase } from '../index'
import {
  auditEvents,
  generatedRuns,
  playbooks,
  playbookVersions,
  repositories,
  repositoryProfileRevisions,
} from '../schema'

type GeneratedRunRow = typeof generatedRuns.$inferSelect
type Database = ReturnType<typeof getDatabase>
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

interface GeneratedRunCursor {
  readonly generatedAt: string
  readonly id: string
}

export interface GeneratedRunTransaction {
  acquireIdempotencyLock(workspaceId: string, key: string): Promise<void>
  findByIdempotencyKey(
    workspaceId: string,
    key: string,
  ): Promise<GeneratedRun | null>
  insert(run: GeneratedRun): Promise<GeneratedRun>
  appendCreationAudit(run: GeneratedRun): Promise<void>
}

export interface GeneratedRunTransactionRunner {
  run<T>(work: (transaction: GeneratedRunTransaction) => Promise<T>): Promise<T>
}

function isJsonValue(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isJsonValue)
  if (typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.values(value).every(isJsonValue)
  )
}

function validLint(value: unknown): value is GeneratedRun['lint'] {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return false
  const lint = value as Record<string, unknown>
  if (!['ready', 'warning', 'blocked'].includes(String(lint.exportReadiness)))
    return false
  if (!Array.isArray(lint.findings)) return false
  return lint.findings.every((finding) => {
    if (
      finding === null ||
      typeof finding !== 'object' ||
      Array.isArray(finding)
    )
      return false
    const item = finding as Record<string, unknown>
    return (
      typeof item.ruleId === 'string' &&
      item.ruleId.length > 0 &&
      ['info', 'warning', 'error'].includes(String(item.severity)) &&
      typeof item.message === 'string' &&
      typeof item.source === 'string' &&
      (item.controlPath === undefined ||
        item.controlPath === null ||
        typeof item.controlPath === 'string')
    )
  })
}

function validRepositorySnapshot(
  value: GeneratedRun['snapshots']['repositoryProfile'],
): boolean {
  if (value === null) return true
  // Milestone 0 stored the canonical RepositoryProfile document directly.
  // Keep those immutable historical records readable while requiring all new
  // M4 snapshots to carry their revision and repository identity wrapper.
  if ('apiVersion' in value && 'kind' in value) {
    return validateRepositoryProfile(value).valid
  }
  const revisionId = value.revisionId
  const repositoryId = value.repositoryId
  const revisionNumber = value.revisionNumber
  const contentDigest = value.contentDigest
  const profile = value.profile
  if (
    typeof revisionId !== 'string' ||
    typeof repositoryId !== 'string' ||
    !Number.isSafeInteger(revisionNumber) ||
    (revisionNumber as number) < 1 ||
    typeof contentDigest !== 'string' ||
    !/^[0-9a-f]{64}$/u.test(contentDigest) ||
    profile === null ||
    typeof profile !== 'object' ||
    Array.isArray(profile)
  ) {
    return false
  }
  const validation = validateRepositoryProfile(profile)
  return (
    validation.valid &&
    validation.contentDigest === contentDigest &&
    validation.profile.metadata.contentDigest === contentDigest &&
    validation.profile.metadata.revision === revisionNumber
  )
}

export function assertGeneratedRunPersistenceIntegrity(
  run: GeneratedRun,
): void {
  const validSnapshots =
    isJsonValue(run.snapshots.playbook) &&
    validRepositorySnapshot(run.snapshots.repositoryProfile) &&
    isJsonValue(run.snapshots.normalizedInput) &&
    isJsonValue(run.snapshots.policy) &&
    Array.isArray(run.snapshots.provenance) &&
    isJsonValue(run.snapshots.provenance)
  const validDigest =
    /^[0-9a-f]{64}$/u.test(run.renderDigest) &&
    computeRenderDigest(run.renderedPrompt) === run.renderDigest
  const validIdempotencyKey =
    run.idempotencyKey.length > 0 &&
    run.idempotencyKey.length <= 255 &&
    run.idempotencyKey.trim() === run.idempotencyKey
  if (
    !validSnapshots ||
    !validLint(run.lint) ||
    !validDigest ||
    !validIdempotencyKey
  ) {
    throw new DomainError(
      'generated_run_persistence_corrupt',
      'Persisted generated-run data failed its integrity contract',
    )
  }
}

function invalidCursor(): never {
  throw new DomainError(
    'generated_run_cursor_invalid',
    'Generated-run cursor is invalid',
  )
}

export function encodeGeneratedRunCursor(cursor: GeneratedRunCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

export function decodeGeneratedRunCursor(value: string): GeneratedRunCursor {
  if (value.length === 0 || value.length > 500) invalidCursor()
  try {
    const decoded = JSON.parse(
      Buffer.from(value, 'base64url').toString('utf8'),
    ) as unknown
    if (
      decoded === null ||
      typeof decoded !== 'object' ||
      Array.isArray(decoded) ||
      Object.keys(decoded).length !== 2 ||
      !('generatedAt' in decoded) ||
      !('id' in decoded) ||
      typeof decoded.generatedAt !== 'string' ||
      Number.isNaN(Date.parse(decoded.generatedAt)) ||
      typeof decoded.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
        decoded.id,
      )
    ) {
      invalidCursor()
    }
    return {
      generatedAt: new Date(decoded.generatedAt).toISOString(),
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
      'generated_run_list_limit_invalid',
      'Generated-run list limit must be between 1 and 100',
    )
  }
  return limit
}

function assertHistoryFilters(query: GeneratedRunHistoryQuery): void {
  if (
    query.playbookSlug !== undefined &&
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(query.playbookSlug)
  ) {
    throw new DomainError(
      'generated_run_filter_invalid',
      'Generated-run history filter is invalid',
    )
  }
  if (
    query.repositoryId !== undefined &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      query.repositoryId,
    )
  ) {
    throw new DomainError(
      'generated_run_filter_invalid',
      'Generated-run history filter is invalid',
    )
  }
}

function historyCursorPredicate(cursor: GeneratedRunCursor): SQL {
  const generatedAt = new Date(cursor.generatedAt)
  return or(
    lt(generatedRuns.generatedAt, generatedAt),
    and(
      eq(generatedRuns.generatedAt, generatedAt),
      gt(generatedRuns.id, cursor.id),
    ),
  )!
}

function mapRow(row: GeneratedRunRow): GeneratedRun {
  const run: GeneratedRun = {
    id: row.id,
    workspaceId: row.workspaceId,
    generatedBy: row.generatedBy,
    sourceDraftId: row.sourceDraftId,
    playbookVersionId: row.playbookVersionId,
    snapshots: {
      playbook:
        row.playbookSnapshotJson as GeneratedRun['snapshots']['playbook'],
      repositoryProfile:
        row.repositoryProfileSnapshotJson as GeneratedRun['snapshots']['repositoryProfile'],
      normalizedInput:
        row.normalizedInputJson as GeneratedRun['snapshots']['normalizedInput'],
      policy: row.policySnapshotJson as GeneratedRun['snapshots']['policy'],
      provenance: row.provenanceJson as GeneratedRun['snapshots']['provenance'],
    },
    lint: row.lintResultJson as unknown as GeneratedRun['lint'],
    renderedPrompt: row.renderedPrompt,
    renderDigest: row.renderDigest,
    idempotencyKey: row.idempotencyKey ?? '',
    generatedAt: row.generatedAt.toISOString(),
  }
  assertGeneratedRunPersistenceIntegrity(run)
  return run
}

function sameLogicalRun(left: GeneratedRun, right: GeneratedRun): boolean {
  return isDeepStrictEqual(
    {
      workspaceId: left.workspaceId,
      generatedBy: left.generatedBy,
      sourceDraftId: left.sourceDraftId,
      playbookVersionId: left.playbookVersionId,
      snapshots: left.snapshots,
      lint: left.lint,
      renderedPrompt: left.renderedPrompt,
      renderDigest: left.renderDigest,
      idempotencyKey: left.idempotencyKey,
    },
    {
      workspaceId: right.workspaceId,
      generatedBy: right.generatedBy,
      sourceDraftId: right.sourceDraftId,
      playbookVersionId: right.playbookVersionId,
      snapshots: right.snapshots,
      lint: right.lint,
      renderedPrompt: right.renderedPrompt,
      renderDigest: right.renderDigest,
      idempotencyKey: right.idempotencyKey,
    },
  )
}

class DrizzleGeneratedRunTransaction implements GeneratedRunTransaction {
  constructor(private readonly transaction: Transaction) {}

  async acquireIdempotencyLock(
    workspaceId: string,
    key: string,
  ): Promise<void> {
    await this.transaction.execute(sql`
      select pg_advisory_xact_lock(
        hashtextextended(${`devrunbook:generated-run:${workspaceId}:${key}`}, 0)
      )
    `)
  }

  async findByIdempotencyKey(
    workspaceId: string,
    key: string,
  ): Promise<GeneratedRun | null> {
    const [row] = await this.transaction
      .select()
      .from(generatedRuns)
      .where(
        and(
          eq(generatedRuns.workspaceId, workspaceId),
          eq(generatedRuns.idempotencyKey, key),
        ),
      )
      .limit(1)
    return row ? mapRow(row) : null
  }

  async insert(run: GeneratedRun): Promise<GeneratedRun> {
    const [row] = await this.transaction
      .insert(generatedRuns)
      .values({
        id: run.id,
        workspaceId: run.workspaceId,
        sourceDraftId: run.sourceDraftId,
        playbookVersionId: run.playbookVersionId,
        playbookSnapshotJson: run.snapshots.playbook,
        repositoryProfileSnapshotJson: run.snapshots.repositoryProfile,
        normalizedInputJson: run.snapshots.normalizedInput,
        policySnapshotJson: run.snapshots.policy,
        provenanceJson: run.snapshots.provenance,
        lintResultJson: run.lint,
        renderedPrompt: run.renderedPrompt,
        renderDigest: run.renderDigest,
        idempotencyKey: run.idempotencyKey,
        generatedBy: run.generatedBy,
        generatedAt: new Date(run.generatedAt),
      })
      .returning()
    if (!row) throw new Error('Generated-run insert did not return a row')
    return mapRow(row)
  }

  async appendCreationAudit(run: GeneratedRun): Promise<void> {
    await this.transaction.insert(auditEvents).values({
      occurredAt: new Date(run.generatedAt),
      actorUserId: run.generatedBy,
      workspaceId: run.workspaceId,
      action: 'generated_run.created',
      resourceType: 'generated_run',
      resourceId: run.id,
      outcome: 'success',
      metadataJson: {
        playbookVersionId: run.playbookVersionId,
        renderDigest: run.renderDigest,
      },
    })
  }
}

export class DrizzleGeneratedRunTransactionRunner implements GeneratedRunTransactionRunner {
  constructor(private readonly database: Database = getDatabase()) {}

  run<T>(
    work: (transaction: GeneratedRunTransaction) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction((transaction) =>
      work(new DrizzleGeneratedRunTransaction(transaction)),
    )
  }
}

export class DrizzleGeneratedRunStore
  implements GeneratedRunStore, GeneratedRunReader, GeneratedRunHistoryReader
{
  constructor(
    private readonly runner: GeneratedRunTransactionRunner = new DrizzleGeneratedRunTransactionRunner(),
    private readonly database?: Database,
  ) {}

  createIdempotently(run: GeneratedRun): Promise<StoreGeneratedRunResult> {
    return this.runner.run(async (transaction) => {
      await transaction.acquireIdempotencyLock(
        run.workspaceId,
        run.idempotencyKey,
      )
      const existing = await transaction.findByIdempotencyKey(
        run.workspaceId,
        run.idempotencyKey,
      )
      if (existing) {
        if (!sameLogicalRun(existing, run)) {
          throw new DomainError(
            'generated_run_idempotency_conflict',
            'Idempotency key is already associated with different generated-task input',
          )
        }
        return { run: existing, created: false }
      }
      const created = await transaction.insert(run)
      await transaction.appendCreationAudit(created)
      return { run: created, created: true }
    })
  }

  async findByIdForWorkspace(
    workspaceId: string,
    runId: string,
  ): Promise<GeneratedRun | null> {
    const [row] = await (this.database ?? getDatabase())
      .select()
      .from(generatedRuns)
      .where(
        and(
          eq(generatedRuns.workspaceId, workspaceId),
          eq(generatedRuns.id, runId),
        ),
      )
      .limit(1)
    return row ? mapRow(row) : null
  }

  async listForWorkspace(
    workspaceId: string,
    query: GeneratedRunHistoryQuery,
  ): Promise<GeneratedRunPage> {
    const limit = boundedLimit(query.limit)
    assertHistoryFilters(query)
    const predicates: SQL[] = [eq(generatedRuns.workspaceId, workspaceId)]
    if (query.playbookSlug !== undefined) {
      predicates.push(eq(playbooks.slug, query.playbookSlug))
    }
    if (query.cursor) {
      predicates.push(
        historyCursorPredicate(decodeGeneratedRunCursor(query.cursor)),
      )
    }
    const database = this.database ?? getDatabase()
    const rows = query.repositoryId
      ? await database
          .select({ run: generatedRuns })
          .from(generatedRuns)
          .innerJoin(
            playbookVersions,
            eq(generatedRuns.playbookVersionId, playbookVersions.id),
          )
          .innerJoin(playbooks, eq(playbookVersions.playbookId, playbooks.id))
          .innerJoin(
            repositoryProfileRevisions,
            sql`${repositoryProfileRevisions.id}::text = ${generatedRuns.repositoryProfileSnapshotJson}->>'revisionId'`,
          )
          .innerJoin(
            repositories,
            eq(repositoryProfileRevisions.repositoryId, repositories.id),
          )
          .where(
            and(
              ...predicates,
              eq(repositories.workspaceId, workspaceId),
              eq(repositories.id, query.repositoryId),
              sql`${generatedRuns.repositoryProfileSnapshotJson}->>'repositoryId' = ${repositories.id}::text`,
              sql`${generatedRuns.repositoryProfileSnapshotJson}->>'revisionNumber' = ${repositoryProfileRevisions.revisionNumber}::text`,
              sql`${generatedRuns.repositoryProfileSnapshotJson}->>'contentDigest' = ${repositoryProfileRevisions.contentDigest}`,
            ),
          )
          .orderBy(desc(generatedRuns.generatedAt), asc(generatedRuns.id))
          .limit(limit + 1)
      : await database
          .select({ run: generatedRuns })
          .from(generatedRuns)
          .innerJoin(
            playbookVersions,
            eq(generatedRuns.playbookVersionId, playbookVersions.id),
          )
          .innerJoin(playbooks, eq(playbookVersions.playbookId, playbooks.id))
          .where(and(...predicates))
          .orderBy(desc(generatedRuns.generatedAt), asc(generatedRuns.id))
          .limit(limit + 1)
    const items = rows.slice(0, limit).map((row) => mapRow(row.run))
    const last = rows.length > limit ? rows[limit - 1]?.run : undefined
    return {
      items,
      nextCursor: last
        ? encodeGeneratedRunCursor({
            generatedAt: last.generatedAt.toISOString(),
            id: last.id,
          })
        : null,
    }
  }
}
