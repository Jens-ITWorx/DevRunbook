import type {
  CreateStoredGiteaIntegrationRequest,
  ExternalGiteaRepository,
  ForgeCapabilityName,
  ForgeCapabilityState,
  GiteaIntegrationStore,
  GiteaIntegrationWithSecret,
  GiteaProbeResult,
  GiteaSafeErrorCode,
  SafeGiteaIntegration,
  StoredSecretEnvelope,
} from '@devrunbook/application'
import { forgeCapabilityNames } from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import { and, asc, desc, eq, sql } from 'drizzle-orm'

import { getDatabase } from '../index'
import {
  auditEvents,
  integrationSecrets,
  integrations,
  repositories,
  repositorySnapshots,
} from '../schema'

type Database = ReturnType<typeof getDatabase>
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type IntegrationRow = typeof integrations.$inferSelect
type SecretRow = typeof integrationSecrets.$inferSelect

export interface ImportedGiteaRepository {
  readonly id: string
  readonly workspaceId: string
  readonly integrationId: string
  readonly externalId: string
  readonly owner: string
  readonly name: string
  readonly displayName: string
  readonly defaultBranch: string | null
  readonly archived: boolean
  readonly created: boolean
}

export type ImportedGiteaRepositoryIdentity = Omit<
  ImportedGiteaRepository,
  'created'
>

export interface ImportedGiteaRepositoryStatus extends ImportedGiteaRepositoryIdentity {
  readonly latestSnapshotState:
    'collecting' | 'complete' | 'failed' | 'cancelled' | null
  readonly latestSnapshotAt: string | null
  readonly hasCompletedSnapshot: boolean
}

const capabilityNames = new Set<string>(forgeCapabilityNames)
const capabilityStates = new Set<string>([
  'supported',
  'unsupported',
  'forbidden',
  'temporarily_unavailable',
])

function invalidPersistence(message: string): never {
  throw new DomainError('gitea_persistence_invalid', message)
}

function assertCapabilities(
  value: unknown,
): asserts value is Readonly<
  Partial<Record<ForgeCapabilityName, ForgeCapabilityState>>
> {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    Object.entries(value).some(
      ([name, state]) =>
        !capabilityNames.has(name) ||
        typeof state !== 'string' ||
        !capabilityStates.has(state),
    )
  ) {
    invalidPersistence('Gitea capability snapshot is invalid')
  }
}

export function assertStoredSecretEnvelope(secret: StoredSecretEnvelope): void {
  if (
    secret.envelopeVersion !== 1 ||
    secret.keyVersion.trim().length === 0 ||
    secret.keyVersion.length > 64 ||
    secret.nonce.byteLength !== 12 ||
    secret.ciphertext.byteLength === 0 ||
    secret.authTag.byteLength !== 16 ||
    secret.lastFour.length !== 4
  ) {
    throw new DomainError(
      'integration_secret_envelope_invalid',
      'Encrypted integration secret envelope is invalid',
    )
  }
}

function safeProjection(row: {
  integration: IntegrationRow
  secret: SecretRow | null
}): SafeGiteaIntegration {
  assertCapabilities(row.integration.capabilitiesJson)
  const remoteIdentity =
    row.integration.remoteIdentityId && row.integration.remoteIdentityLogin
      ? {
          id: row.integration.remoteIdentityId,
          login: row.integration.remoteIdentityLogin,
        }
      : null
  return {
    id: row.integration.id,
    workspaceId: row.integration.workspaceId,
    displayName: row.integration.displayName,
    baseUrl: row.integration.baseUrl,
    status: row.integration.status as SafeGiteaIntegration['status'],
    capabilities: structuredClone(row.integration.capabilitiesJson),
    serverVersion: row.integration.serverVersion,
    remoteIdentity,
    healthCode: row.integration.healthCode as GiteaSafeErrorCode | null,
    lastCheckedAt: row.integration.lastCheckedAt?.toISOString() ?? null,
    secretLastFour: row.secret?.lastFour ?? null,
    createdAt: row.integration.createdAt.toISOString(),
    updatedAt: row.integration.updatedAt.toISOString(),
  }
}

function storedEnvelope(row: SecretRow): StoredSecretEnvelope {
  if (row.lastFour === null) {
    throw new Error('Stored integration secret is missing its safe suffix')
  }
  const envelope: StoredSecretEnvelope = {
    envelopeVersion: row.envelopeVersion,
    keyVersion: row.keyVersion,
    nonce: Buffer.from(row.nonce),
    ciphertext: Buffer.from(row.ciphertext),
    authTag: Buffer.from(row.authTag),
    lastFour: row.lastFour,
  }
  assertStoredSecretEnvelope(envelope)
  return envelope
}

function persistedProbeStatus(probe: GiteaProbeResult): 'healthy' | 'degraded' {
  return probe.status === 'healthy' ? 'healthy' : 'degraded'
}

function probeColumns(probe: GiteaProbeResult, now: Date) {
  assertCapabilities(probe.capabilities)
  return {
    baseUrl: probe.normalizedBaseUrl,
    status: persistedProbeStatus(probe),
    capabilitiesJson: probe.capabilities,
    serverVersion: probe.serverVersion,
    remoteIdentityId: probe.remoteIdentity?.id ?? null,
    remoteIdentityLogin: probe.remoteIdentity?.login ?? null,
    healthCode: probe.healthCode,
    lastCheckedAt: now,
    updatedAt: now,
  } as const
}

async function findJoined(
  database: Database | Transaction,
  workspaceId: string,
  integrationId: string,
) {
  const [row] = await database
    .select({ integration: integrations, secret: integrationSecrets })
    .from(integrations)
    .leftJoin(
      integrationSecrets,
      and(
        eq(integrationSecrets.integrationId, integrations.id),
        eq(integrationSecrets.secretKind, 'access_token'),
      ),
    )
    .where(
      and(
        eq(integrations.workspaceId, workspaceId),
        eq(integrations.id, integrationId),
        eq(integrations.type, 'gitea'),
      ),
    )
    .limit(1)
  return row ?? null
}

export class DrizzleGiteaIntegrationStore implements GiteaIntegrationStore {
  constructor(private readonly database: Database = getDatabase()) {}

  async listSafeForWorkspace(
    workspaceId: string,
  ): Promise<readonly SafeGiteaIntegration[]> {
    const rows = await this.database
      .select({ integration: integrations, secret: integrationSecrets })
      .from(integrations)
      .leftJoin(
        integrationSecrets,
        and(
          eq(integrationSecrets.integrationId, integrations.id),
          eq(integrationSecrets.secretKind, 'access_token'),
        ),
      )
      .where(
        and(
          eq(integrations.workspaceId, workspaceId),
          eq(integrations.type, 'gitea'),
        ),
      )
      .orderBy(asc(integrations.displayName), asc(integrations.id))
    return rows.map(safeProjection)
  }

  async findSafeForWorkspace(
    workspaceId: string,
    integrationId: string,
  ): Promise<SafeGiteaIntegration | null> {
    const row = await findJoined(this.database, workspaceId, integrationId)
    return row ? safeProjection(row) : null
  }

  async findWithSecretForWorkspace(
    workspaceId: string,
    integrationId: string,
  ): Promise<GiteaIntegrationWithSecret | null> {
    const row = await findJoined(this.database, workspaceId, integrationId)
    if (!row?.secret) return null
    return {
      integration: safeProjection(row),
      secret: storedEnvelope(row.secret),
      allowPrivateHttp: row.integration.allowPrivateHttp,
      requestTimeoutMs: row.integration.requestTimeoutMs,
    }
  }

  async createWithSecret(
    request: CreateStoredGiteaIntegrationRequest,
  ): Promise<SafeGiteaIntegration> {
    assertStoredSecretEnvelope(request.secret)
    const now = new Date()
    return this.database.transaction(async (transaction) => {
      const [integration] = await transaction
        .insert(integrations)
        .values({
          id: request.id,
          workspaceId: request.workspaceId,
          type: 'gitea',
          displayName: request.displayName,
          allowPrivateHttp: request.allowPrivateHttp,
          requestTimeoutMs: request.requestTimeoutMs,
          createdBy: request.createdBy,
          createdAt: now,
          ...probeColumns(request.probe, now),
        })
        .returning()
      if (!integration) throw new Error('Integration insert returned no row')
      await transaction.insert(integrationSecrets).values({
        integrationId: integration.id,
        secretKind: 'access_token',
        envelopeVersion: request.secret.envelopeVersion,
        keyVersion: request.secret.keyVersion,
        nonce: Buffer.from(request.secret.nonce),
        ciphertext: Buffer.from(request.secret.ciphertext),
        authTag: Buffer.from(request.secret.authTag),
        lastFour: request.secret.lastFour,
        createdAt: now,
      })
      await transaction.insert(auditEvents).values({
        occurredAt: now,
        actorUserId: request.createdBy,
        workspaceId: request.workspaceId,
        action: 'integration.created',
        resourceType: 'integration',
        resourceId: integration.id,
        outcome: 'success',
        metadataJson: {
          type: 'gitea',
          status: persistedProbeStatus(request.probe),
        },
      })
      const row = await findJoined(
        transaction,
        request.workspaceId,
        integration.id,
      )
      if (!row) throw new Error('Created integration could not be reloaded')
      return safeProjection(row)
    })
  }

  async updateHealth(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly actorId: string
    readonly probe: GiteaProbeResult
  }): Promise<SafeGiteaIntegration | null> {
    const now = new Date()
    return this.database.transaction(async (transaction) => {
      const [updated] = await transaction
        .update(integrations)
        .set(probeColumns(request.probe, now))
        .where(
          and(
            eq(integrations.workspaceId, request.workspaceId),
            eq(integrations.id, request.integrationId),
            eq(integrations.type, 'gitea'),
          ),
        )
        .returning({ id: integrations.id })
      if (!updated) return null
      await transaction.insert(auditEvents).values({
        occurredAt: now,
        actorUserId: request.actorId,
        workspaceId: request.workspaceId,
        action: 'integration.connection_tested',
        resourceType: 'integration',
        resourceId: updated.id,
        outcome: request.probe.status === 'healthy' ? 'success' : 'failed',
        metadataJson: {
          status: persistedProbeStatus(request.probe),
          ...(request.probe.healthCode
            ? { code: request.probe.healthCode }
            : {}),
        },
      })
      const row = await findJoined(transaction, request.workspaceId, updated.id)
      return row ? safeProjection(row) : null
    })
  }

  async rotateSecret(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly actorId: string
    readonly secret: StoredSecretEnvelope
    readonly probe: GiteaProbeResult
  }): Promise<SafeGiteaIntegration | null> {
    assertStoredSecretEnvelope(request.secret)
    const now = new Date()
    return this.database.transaction(async (transaction) => {
      const [integration] = await transaction
        .select({ id: integrations.id })
        .from(integrations)
        .where(
          and(
            eq(integrations.workspaceId, request.workspaceId),
            eq(integrations.id, request.integrationId),
            eq(integrations.type, 'gitea'),
          ),
        )
        .limit(1)
        .for('update')
      if (!integration) return null
      const [secret] = await transaction
        .update(integrationSecrets)
        .set({
          envelopeVersion: request.secret.envelopeVersion,
          keyVersion: request.secret.keyVersion,
          nonce: Buffer.from(request.secret.nonce),
          ciphertext: Buffer.from(request.secret.ciphertext),
          authTag: Buffer.from(request.secret.authTag),
          lastFour: request.secret.lastFour,
          rotatedAt: now,
        })
        .where(
          and(
            eq(integrationSecrets.integrationId, integration.id),
            eq(integrationSecrets.secretKind, 'access_token'),
          ),
        )
        .returning({ id: integrationSecrets.id })
      if (!secret) throw new Error('Integration credential is missing')
      await transaction
        .update(integrations)
        .set(probeColumns(request.probe, now))
        .where(eq(integrations.id, integration.id))
      await transaction.insert(auditEvents).values({
        occurredAt: now,
        actorUserId: request.actorId,
        workspaceId: request.workspaceId,
        action: 'integration.secret_rotated',
        resourceType: 'integration',
        resourceId: integration.id,
        outcome: 'success',
        metadataJson: {
          secretKind: 'access-token',
          keyVersion: request.secret.keyVersion,
          lastFour: request.secret.lastFour,
          status: persistedProbeStatus(request.probe),
        },
      })
      const row = await findJoined(
        transaction,
        request.workspaceId,
        integration.id,
      )
      return row ? safeProjection(row) : null
    })
  }

  async deleteForWorkspace(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly actorId: string
  }): Promise<boolean> {
    return this.database.transaction(async (transaction) => {
      const [deleted] = await transaction
        .delete(integrations)
        .where(
          and(
            eq(integrations.workspaceId, request.workspaceId),
            eq(integrations.id, request.integrationId),
            eq(integrations.type, 'gitea'),
          ),
        )
        .returning({ id: integrations.id })
      if (!deleted) return false
      await transaction.insert(auditEvents).values({
        actorUserId: request.actorId,
        workspaceId: request.workspaceId,
        action: 'integration.deleted',
        resourceType: 'integration',
        resourceId: deleted.id,
        outcome: 'success',
        metadataJson: { type: 'gitea' },
      })
      return true
    })
  }

  async importExternalRepository(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly repository: ExternalGiteaRepository
    readonly now?: Date
  }): Promise<ImportedGiteaRepository | null> {
    const now = request.now ?? new Date()
    return this.database.transaction(async (transaction) => {
      await transaction.execute(sql`
        select pg_advisory_xact_lock(
          hashtextextended(${`devrunbook:gitea-repository:${request.workspaceId}:${request.integrationId}:${request.repository.externalId}`}, 0)
        )
      `)
      const [integration] = await transaction
        .select({ id: integrations.id })
        .from(integrations)
        .where(
          and(
            eq(integrations.workspaceId, request.workspaceId),
            eq(integrations.id, request.integrationId),
            eq(integrations.type, 'gitea'),
          ),
        )
        .limit(1)
      if (!integration) return null
      const [existing] = await transaction
        .select()
        .from(repositories)
        .where(
          and(
            eq(repositories.workspaceId, request.workspaceId),
            eq(repositories.integrationId, integration.id),
            eq(repositories.externalId, request.repository.externalId),
            eq(repositories.sourceType, 'gitea'),
          ),
        )
        .limit(1)
      const displayName = `${request.repository.owner}/${request.repository.name}`
      const [row] = existing
        ? await transaction
            .update(repositories)
            .set({
              externalOwner: request.repository.owner,
              externalName: request.repository.name,
              displayName,
              defaultBranch: request.repository.defaultBranch,
              archived: request.repository.archived,
              updatedAt: now,
            })
            .where(eq(repositories.id, existing.id))
            .returning()
        : await transaction
            .insert(repositories)
            .values({
              workspaceId: request.workspaceId,
              integrationId: integration.id,
              sourceType: 'gitea',
              externalId: request.repository.externalId,
              externalOwner: request.repository.owner,
              externalName: request.repository.name,
              displayName,
              defaultBranch: request.repository.defaultBranch,
              archived: request.repository.archived,
              createdAt: now,
              updatedAt: now,
            })
            .returning()
      if (!row) throw new Error('Repository import returned no row')
      return {
        id: row.id,
        workspaceId: row.workspaceId,
        integrationId: row.integrationId!,
        externalId: row.externalId!,
        owner: row.externalOwner!,
        name: row.externalName!,
        displayName: row.displayName,
        defaultBranch: row.defaultBranch,
        archived: row.archived,
        created: !existing,
      }
    })
  }

  async findImportedRepositoryForWorkspace(
    workspaceId: string,
    repositoryId: string,
  ): Promise<ImportedGiteaRepositoryIdentity | null> {
    const [row] = await this.database
      .select({
        id: repositories.id,
        workspaceId: repositories.workspaceId,
        integrationId: repositories.integrationId,
        externalId: repositories.externalId,
        owner: repositories.externalOwner,
        name: repositories.externalName,
        displayName: repositories.displayName,
        defaultBranch: repositories.defaultBranch,
        archived: repositories.archived,
      })
      .from(repositories)
      .innerJoin(
        integrations,
        and(
          eq(integrations.id, repositories.integrationId),
          eq(integrations.workspaceId, repositories.workspaceId),
          eq(integrations.type, 'gitea'),
        ),
      )
      .where(
        and(
          eq(repositories.id, repositoryId),
          eq(repositories.workspaceId, workspaceId),
          eq(repositories.sourceType, 'gitea'),
        ),
      )
      .limit(1)
    if (!row) return null
    if (!row.integrationId || !row.externalId || !row.owner || !row.name) {
      invalidPersistence('Imported Gitea repository identity is incomplete')
    }
    return {
      ...row,
      integrationId: row.integrationId,
      externalId: row.externalId,
      owner: row.owner,
      name: row.name,
    }
  }

  async listImportedRepositoriesForIntegration(
    workspaceId: string,
    integrationId: string,
  ): Promise<readonly ImportedGiteaRepositoryStatus[]> {
    const rows = await this.database
      .select({
        id: repositories.id,
        workspaceId: repositories.workspaceId,
        integrationId: repositories.integrationId,
        externalId: repositories.externalId,
        owner: repositories.externalOwner,
        name: repositories.externalName,
        displayName: repositories.displayName,
        defaultBranch: repositories.defaultBranch,
        archived: repositories.archived,
      })
      .from(repositories)
      .innerJoin(
        integrations,
        and(
          eq(integrations.id, repositories.integrationId),
          eq(integrations.workspaceId, repositories.workspaceId),
          eq(integrations.type, 'gitea'),
        ),
      )
      .where(
        and(
          eq(repositories.workspaceId, workspaceId),
          eq(repositories.integrationId, integrationId),
          eq(repositories.sourceType, 'gitea'),
        ),
      )
      .orderBy(asc(repositories.displayName), asc(repositories.id))
      .limit(101)

    return Promise.all(
      rows.map(async (row) => {
        if (!row.integrationId || !row.externalId || !row.owner || !row.name) {
          invalidPersistence('Imported Gitea repository identity is incomplete')
        }
        const [latest] = await this.database
          .select({ snapshot: repositorySnapshots })
          .from(repositorySnapshots)
          .where(eq(repositorySnapshots.repositoryId, row.id))
          .orderBy(
            desc(repositorySnapshots.createdAt),
            desc(repositorySnapshots.id),
          )
          .limit(1)
        const [completed] = await this.database
          .select({ id: repositorySnapshots.id })
          .from(repositorySnapshots)
          .where(
            and(
              eq(repositorySnapshots.repositoryId, row.id),
              eq(repositorySnapshots.state, 'complete'),
            ),
          )
          .limit(1)
        return {
          ...row,
          integrationId: row.integrationId,
          externalId: row.externalId,
          owner: row.owner,
          name: row.name,
          latestSnapshotState:
            (latest?.snapshot
              .state as ImportedGiteaRepositoryStatus['latestSnapshotState']) ??
            null,
          latestSnapshotAt:
            latest?.snapshot.capturedAt?.toISOString() ??
            latest?.snapshot.createdAt.toISOString() ??
            null,
          hasCompletedSnapshot: Boolean(completed),
        }
      }),
    )
  }
}
