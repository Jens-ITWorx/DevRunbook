import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

import { DomainError } from '@devrunbook/domain'
import {
  applyRepositoryProfileServerMetadata,
  type RepositoryProfile,
  validateRepositoryProfile,
} from '@devrunbook/repository-intel'
import { and, desc, eq, sql } from 'drizzle-orm'

import { getDatabase } from '../index'
import {
  auditEvents,
  integrations,
  jobs,
  repositories,
  repositoryFindings,
  repositoryProfileRevisions,
  repositorySnapshots,
  users,
  workspaceMemberships,
} from '../schema'

type Database = ReturnType<typeof getDatabase>
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

export type RepositorySnapshotState =
  'collecting' | 'complete' | 'failed' | 'cancelled'

export interface RepositorySnapshotFindingInput {
  readonly ruleId: string
  readonly severity: 'info' | 'low' | 'medium' | 'high' | 'critical'
  readonly title: string
  readonly rationale: string
  readonly evidencePointer: string
  readonly recommendedPlaybookSlug?: string | null
}

export interface RepositorySnapshotRecord {
  readonly id: string
  readonly repositoryId: string
  readonly integrationId: string | null
  readonly state: RepositorySnapshotState
  readonly capturedAt: string | null
  readonly capabilities: JsonValue
  readonly evidence: JsonValue
  readonly evidenceDigest: string | null
  readonly syncJobId: string | null
  readonly createdAt: string
}

export interface CompletedRepositorySnapshot {
  readonly snapshotId: string
  readonly snapshot: RepositorySnapshotRecord
  readonly profileRevision: {
    readonly id: string
    readonly revisionNumber: number
    readonly contentDigest: string
  } | null
  readonly findingCount: number
}

function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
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

function assertJson(value: unknown, field: string): asserts value is JsonValue {
  if (!isJsonValue(value)) {
    throw new DomainError(
      'repository_snapshot_input_invalid',
      `${field} must be finite JSON data`,
    )
  }
  const visit = (item: JsonValue): boolean => {
    if (typeof item === 'string') {
      return /\bBearer\s+\S+|\b(?:password|secret|token)\s*[:=]\s*\S+/iu.test(
        item,
      )
    }
    if (Array.isArray(item)) return item.some(visit)
    if (item && typeof item === 'object') {
      return Object.entries(item).some(
        ([key, nested]) =>
          /^(?:authorization|password|secret|token|accessToken|apiKey)$/iu.test(
            key,
          ) || visit(nested),
      )
    }
    return false
  }
  if (visit(value)) {
    throw new DomainError(
      'repository_snapshot_sensitive_data',
      `${field} contains secret-like data`,
    )
  }
}

function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as { readonly [key: string]: JsonValue }
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key]!)}`)
    .join(',')}}`
}

export function digestRepositoryEvidence(evidence: unknown): string {
  assertJson(evidence, 'evidence')
  return createHash('sha256').update(canonicalJson(evidence)).digest('hex')
}

function mapSnapshot(
  row: typeof repositorySnapshots.$inferSelect,
): RepositorySnapshotRecord {
  assertJson(row.capabilitySnapshotJson, 'stored capabilities')
  assertJson(row.evidenceJson, 'stored evidence')
  return {
    id: row.id,
    repositoryId: row.repositoryId,
    integrationId: row.integrationId,
    state: row.state as RepositorySnapshotState,
    capturedAt: row.capturedAt?.toISOString() ?? null,
    capabilities: structuredClone(row.capabilitySnapshotJson),
    evidence: structuredClone(row.evidenceJson),
    evidenceDigest: row.evidenceDigest,
    syncJobId: row.syncJobId,
    createdAt: row.createdAt.toISOString(),
  }
}

function requiredText(value: string, field: string, maximum: number): string {
  const normalized = value.trim()
  if (
    normalized.length === 0 ||
    normalized.length > maximum ||
    [...normalized].some((character) => character.charCodeAt(0) < 0x20)
  ) {
    throw new DomainError(
      'repository_snapshot_input_invalid',
      `${field} is invalid`,
    )
  }
  return normalized
}

function validatedFindings(
  findings: readonly RepositorySnapshotFindingInput[],
): readonly RepositorySnapshotFindingInput[] {
  if (findings.length > 1_000) {
    throw new DomainError(
      'repository_snapshot_input_invalid',
      'Snapshot contains too many findings',
    )
  }
  const identities = new Set<string>()
  return findings.map((finding) => {
    const normalized = {
      ...finding,
      ruleId: requiredText(finding.ruleId, 'finding.ruleId', 128),
      title: requiredText(finding.title, 'finding.title', 255),
      rationale: requiredText(finding.rationale, 'finding.rationale', 4_096),
      evidencePointer: requiredText(
        finding.evidencePointer,
        'finding.evidencePointer',
        1_024,
      ),
      recommendedPlaybookSlug: finding.recommendedPlaybookSlug
        ? requiredText(
            finding.recommendedPlaybookSlug,
            'finding.recommendedPlaybookSlug',
            128,
          )
        : null,
    }
    const identity = `${normalized.ruleId}\0${normalized.evidencePointer}`
    if (identities.has(identity)) {
      throw new DomainError(
        'repository_snapshot_input_invalid',
        'Snapshot contains duplicate findings',
      )
    }
    identities.add(identity)
    return normalized
  })
}

function snapshotNotCollecting(): never {
  throw new DomainError(
    'repository_snapshot_state_conflict',
    'Repository snapshot is not collecting',
  )
}

async function findSnapshotForWorkspace(
  database: Database | Transaction,
  workspaceId: string,
  snapshotId: string,
): Promise<typeof repositorySnapshots.$inferSelect | null> {
  const [row] = await database
    .select({ snapshot: repositorySnapshots })
    .from(repositorySnapshots)
    .innerJoin(
      repositories,
      eq(repositorySnapshots.repositoryId, repositories.id),
    )
    .where(
      and(
        eq(repositories.workspaceId, workspaceId),
        eq(repositorySnapshots.id, snapshotId),
      ),
    )
    .limit(1)
  return row?.snapshot ?? null
}

export class RepositorySnapshotStore {
  constructor(private readonly database: Database = getDatabase()) {}

  async beginCollection(request: {
    readonly workspaceId: string
    readonly repositoryId: string
    readonly integrationId: string
    readonly syncJobId: string | null
    readonly now?: Date
  }): Promise<RepositorySnapshotRecord | null> {
    const now = request.now ?? new Date()
    return this.database.transaction(async (transaction) => {
      if (request.syncJobId) {
        const [existing] = await transaction
          .select({
            snapshot: repositorySnapshots,
            workspaceId: repositories.workspaceId,
          })
          .from(repositorySnapshots)
          .innerJoin(
            repositories,
            eq(repositorySnapshots.repositoryId, repositories.id),
          )
          .where(eq(repositorySnapshots.syncJobId, request.syncJobId))
          .limit(1)
        if (existing) {
          if (
            existing.workspaceId !== request.workspaceId ||
            existing.snapshot.repositoryId !== request.repositoryId ||
            existing.snapshot.integrationId !== request.integrationId
          ) {
            throw new DomainError(
              'repository_snapshot_idempotency_conflict',
              'Snapshot job is already associated with different input',
            )
          }
          return mapSnapshot(existing.snapshot)
        }
        const [job] = await transaction
          .select({ id: jobs.id })
          .from(jobs)
          .where(
            and(
              eq(jobs.id, request.syncJobId),
              eq(jobs.workspaceId, request.workspaceId),
            ),
          )
          .limit(1)
        if (!job) return null
      }
      const [identity] = await transaction
        .select({
          repositoryId: repositories.id,
          integrationId: integrations.id,
        })
        .from(repositories)
        .innerJoin(
          integrations,
          eq(repositories.integrationId, integrations.id),
        )
        .where(
          and(
            eq(repositories.workspaceId, request.workspaceId),
            eq(repositories.id, request.repositoryId),
            eq(repositories.sourceType, 'gitea'),
            eq(integrations.workspaceId, request.workspaceId),
            eq(integrations.id, request.integrationId),
            eq(integrations.type, 'gitea'),
          ),
        )
        .limit(1)
        .for('update')
      if (!identity) return null
      const [snapshot] = await transaction
        .insert(repositorySnapshots)
        .values({
          repositoryId: identity.repositoryId,
          integrationId: identity.integrationId,
          state: 'collecting',
          capabilitySnapshotJson: {},
          evidenceJson: {},
          syncJobId: request.syncJobId,
          createdAt: now,
        })
        .returning()
      if (!snapshot) throw new Error('Snapshot insert returned no row')
      return mapSnapshot(snapshot)
    })
  }

  async resolveCollectionTarget(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly repositoryId: string
    readonly syncJobId: string
  }): Promise<{
    readonly snapshotId: string
    readonly owner: string
    readonly name: string
  } | null> {
    const [target] = await this.database
      .select({
        snapshotId: repositorySnapshots.id,
        owner: repositories.externalOwner,
        name: repositories.externalName,
      })
      .from(repositorySnapshots)
      .innerJoin(
        repositories,
        eq(repositories.id, repositorySnapshots.repositoryId),
      )
      .innerJoin(
        integrations,
        eq(integrations.id, repositorySnapshots.integrationId),
      )
      .where(
        and(
          eq(repositories.workspaceId, request.workspaceId),
          eq(repositories.id, request.repositoryId),
          eq(repositories.sourceType, 'gitea'),
          eq(integrations.workspaceId, request.workspaceId),
          eq(integrations.id, request.integrationId),
          eq(integrations.type, 'gitea'),
          eq(repositorySnapshots.syncJobId, request.syncJobId),
          eq(repositorySnapshots.state, 'collecting'),
        ),
      )
      .limit(1)
    if (!target) return null
    if (!target.owner || !target.name) {
      throw new DomainError(
        'repository_snapshot_identity_invalid',
        'Repository snapshot identity is incomplete',
      )
    }
    return {
      snapshotId: target.snapshotId,
      owner: target.owner,
      name: target.name,
    }
  }

  async completeCollection(request: {
    readonly workspaceId: string
    readonly repositoryId: string
    readonly snapshotId: string
    readonly createdBy: string
    readonly capabilities: JsonValue
    readonly evidence: JsonValue
    readonly profile: unknown
    readonly profileRevisionPolicy: 'create-initial-only'
    readonly findings: readonly RepositorySnapshotFindingInput[]
    readonly capturedAt?: Date
  }): Promise<CompletedRepositorySnapshot | null> {
    if (request.profileRevisionPolicy !== 'create-initial-only') {
      throw new DomainError(
        'repository_snapshot_input_invalid',
        'Snapshot profile revision policy is invalid',
      )
    }
    assertJson(request.capabilities, 'capabilities')
    assertJson(request.evidence, 'evidence')
    const findings = validatedFindings(request.findings)
    const capturedAt = request.capturedAt ?? new Date()
    const validation = validateRepositoryProfile(request.profile, {
      verifyDigest: false,
    })
    if (
      !validation.valid ||
      !['gitea', 'mixed'].includes(validation.profile.metadata.source)
    ) {
      throw new DomainError(
        'repository_snapshot_profile_invalid',
        'Snapshot repository profile is invalid',
      )
    }
    const evidenceDigest = digestRepositoryEvidence(request.evidence)
    return this.database.transaction(async (transaction) => {
      const [identity] = await transaction
        .select({ repository: repositories, snapshot: repositorySnapshots })
        .from(repositories)
        .innerJoin(
          repositorySnapshots,
          eq(repositorySnapshots.repositoryId, repositories.id),
        )
        .where(
          and(
            eq(repositories.workspaceId, request.workspaceId),
            eq(repositories.id, request.repositoryId),
            eq(repositorySnapshots.id, request.snapshotId),
          ),
        )
        .limit(1)
        .for('update')
      if (!identity) return null
      if (identity.snapshot.state === 'complete') {
        if (
          identity.snapshot.evidenceDigest !== evidenceDigest ||
          !isDeepStrictEqual(
            identity.snapshot.capabilitySnapshotJson,
            request.capabilities,
          )
        ) {
          throw new DomainError(
            'repository_snapshot_idempotency_conflict',
            'Completed snapshot is associated with different input',
          )
        }
        const [revision] = await transaction
          .select()
          .from(repositoryProfileRevisions)
          .where(
            eq(repositoryProfileRevisions.sourceSnapshotId, request.snapshotId),
          )
          .limit(1)
        const [findingCountRow] = await transaction
          .select({ count: sql<number>`count(*)::int` })
          .from(repositoryFindings)
          .where(eq(repositoryFindings.snapshotId, request.snapshotId))
        return {
          snapshotId: identity.snapshot.id,
          snapshot: mapSnapshot(identity.snapshot),
          profileRevision: revision
            ? {
                id: revision.id,
                revisionNumber: revision.revisionNumber,
                contentDigest: revision.contentDigest,
              }
            : null,
          findingCount: findingCountRow?.count ?? 0,
        }
      }
      if (identity.snapshot.state !== 'collecting') snapshotNotCollecting()
      const [membership] = await transaction
        .select({ userId: users.id })
        .from(users)
        .innerJoin(
          workspaceMemberships,
          eq(workspaceMemberships.userId, users.id),
        )
        .where(
          and(
            eq(users.id, request.createdBy),
            eq(users.status, 'active'),
            eq(workspaceMemberships.workspaceId, request.workspaceId),
          ),
        )
        .limit(1)
      if (!membership) return null
      const [current] = await transaction
        .select({
          id: repositoryProfileRevisions.id,
          revisionNumber: repositoryProfileRevisions.revisionNumber,
        })
        .from(repositoryProfileRevisions)
        .where(
          eq(repositoryProfileRevisions.repositoryId, identity.repository.id),
        )
        .orderBy(desc(repositoryProfileRevisions.revisionNumber))
        .limit(1)
      const revisionNumber = (current?.revisionNumber ?? 0) + 1
      const profileCandidate: RepositoryProfile = {
        ...validation.profile,
        metadata: {
          name: validation.profile.metadata.name,
          source: validation.profile.metadata.source,
          capturedAt: capturedAt.toISOString(),
          revision: revisionNumber,
          ...(validation.profile.metadata.sourceReference
            ? {
                sourceReference: validation.profile.metadata.sourceReference,
              }
            : {}),
        },
      }
      const profile = applyRepositoryProfileServerMetadata(
        profileCandidate,
        revisionNumber,
      )
      const revision = current
        ? null
        : (
            await transaction
              .insert(repositoryProfileRevisions)
              .values({
                repositoryId: identity.repository.id,
                revisionNumber,
                profileJson: profile,
                sourceSnapshotId: identity.snapshot.id,
                contentDigest: profile.metadata.contentDigest!,
                createdBy: request.createdBy,
                createdAt: capturedAt,
              })
              .returning()
          )[0]
      if (!current && !revision)
        throw new Error('Profile revision insert returned no row')
      if (findings.length > 0) {
        await transaction.insert(repositoryFindings).values(
          findings.map((finding) => ({
            snapshotId: identity.snapshot.id,
            ruleId: finding.ruleId,
            severity: finding.severity,
            title: finding.title,
            rationale: finding.rationale,
            evidencePointer: finding.evidencePointer,
            recommendedPlaybookSlug: finding.recommendedPlaybookSlug ?? null,
            status: 'open',
            updatedAt: capturedAt,
          })),
        )
      }
      const [snapshot] = await transaction
        .update(repositorySnapshots)
        .set({
          state: 'complete',
          capturedAt,
          capabilitySnapshotJson: request.capabilities,
          evidenceJson: request.evidence,
          evidenceDigest,
        })
        .where(
          and(
            eq(repositorySnapshots.id, identity.snapshot.id),
            eq(repositorySnapshots.state, 'collecting'),
          ),
        )
        .returning()
      if (!snapshot) snapshotNotCollecting()
      if (revision) {
        await transaction
          .update(repositories)
          .set({
            displayName: profile.metadata.name,
            defaultBranch: profile.spec.defaultBranch ?? null,
            updatedAt: capturedAt,
          })
          .where(
            and(
              eq(repositories.workspaceId, request.workspaceId),
              eq(repositories.id, identity.repository.id),
            ),
          )
      }
      await transaction.insert(auditEvents).values({
        occurredAt: capturedAt,
        actorUserId: request.createdBy,
        workspaceId: request.workspaceId,
        action: 'repository.snapshot_completed',
        resourceType: 'repository_snapshot',
        resourceId: snapshot.id,
        outcome: 'success',
        metadataJson: {
          repositoryId: identity.repository.id,
          evidenceDigest,
          profileRevision: revision?.revisionNumber ?? null,
          profileRevisionCreated: revision !== null,
          findingCount: findings.length,
        },
      })
      return {
        snapshotId: snapshot.id,
        snapshot: mapSnapshot(snapshot),
        profileRevision: revision
          ? {
              id: revision.id,
              revisionNumber,
              contentDigest: revision.contentDigest,
            }
          : null,
        findingCount: findings.length,
      }
    })
  }

  async failCollection(request: {
    readonly workspaceId: string
    readonly snapshotId: string
    readonly safeCode: string
  }): Promise<boolean> {
    const safeCode = requiredText(request.safeCode, 'safeCode', 128)
    if (!/^[A-Z][A-Z0-9_]*$/u.test(safeCode)) {
      throw new DomainError(
        'repository_snapshot_input_invalid',
        'safeCode is invalid',
      )
    }
    const snapshot = await findSnapshotForWorkspace(
      this.database,
      request.workspaceId,
      request.snapshotId,
    )
    if (!snapshot) return false
    const [updated] = await this.database
      .update(repositorySnapshots)
      .set({ state: 'failed', evidenceJson: { failure: { code: safeCode } } })
      .where(
        and(
          eq(repositorySnapshots.id, snapshot.id),
          eq(repositorySnapshots.state, 'collecting'),
        ),
      )
      .returning({ id: repositorySnapshots.id })
    return Boolean(updated)
  }

  async getLastPreflightDigest(request: {
    readonly workspaceId: string
    readonly repositoryId: string
  }): Promise<string | null> {
    const snapshot = await this.getLastComplete(
      request.workspaceId,
      request.repositoryId,
    )
    if (!snapshot?.evidence || typeof snapshot.evidence !== 'object')
      return null
    const digest = (snapshot.evidence as { preflightDigest?: unknown })
      .preflightDigest
    return typeof digest === 'string' && /^[a-f0-9]{64}$/u.test(digest)
      ? digest
      : null
  }

  async cancelUnchangedCollection(request: {
    readonly workspaceId: string
    readonly snapshotId: string
    readonly preflightDigest: string
  }): Promise<boolean> {
    if (!/^[a-f0-9]{64}$/u.test(request.preflightDigest)) {
      throw new DomainError(
        'repository_snapshot_input_invalid',
        'preflightDigest is invalid',
      )
    }
    const snapshot = await findSnapshotForWorkspace(
      this.database,
      request.workspaceId,
      request.snapshotId,
    )
    if (!snapshot) return false
    const [updated] = await this.database
      .update(repositorySnapshots)
      .set({
        state: 'cancelled',
        evidenceJson: {
          unchanged: true,
          preflightDigest: request.preflightDigest,
        },
      })
      .where(
        and(
          eq(repositorySnapshots.id, snapshot.id),
          eq(repositorySnapshots.state, 'collecting'),
        ),
      )
      .returning({ id: repositorySnapshots.id })
    return Boolean(updated)
  }

  async getLastComplete(
    workspaceId: string,
    repositoryId: string,
  ): Promise<RepositorySnapshotRecord | null> {
    const [row] = await this.database
      .select({ snapshot: repositorySnapshots })
      .from(repositorySnapshots)
      .innerJoin(
        repositories,
        eq(repositorySnapshots.repositoryId, repositories.id),
      )
      .where(
        and(
          eq(repositories.workspaceId, workspaceId),
          eq(repositories.id, repositoryId),
          eq(repositorySnapshots.state, 'complete'),
        ),
      )
      .orderBy(
        desc(repositorySnapshots.capturedAt),
        desc(repositorySnapshots.createdAt),
        desc(repositorySnapshots.id),
      )
      .limit(1)
    return row ? mapSnapshot(row.snapshot) : null
  }
}
