import { createHash } from 'node:crypto'

import { DomainError } from '@devrunbook/domain'

import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
  type WorkspaceAuthorizationLookup,
} from '../auth/workspace-authorization'
import {
  enqueueJob,
  type JobJsonValue,
  type JobRecord,
  type JobStore,
} from '../jobs/job-queue'
import type {
  ExternalGiteaRepository,
  GiteaIntegrationStore,
} from './gitea-connections'

export const GITEA_REPOSITORY_SNAPSHOT_JOB =
  'gitea.repository-snapshot' as const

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

export interface GiteaRepositoryImportStore extends Pick<
  GiteaIntegrationStore,
  'findSafeForWorkspace'
> {
  /**
   * Upserts only normalized repository identity fields. It must never inspect
   * repository content or execute commands found in remote data.
   */
  importExternalRepository(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly repository: ExternalGiteaRepository
    readonly now?: Date
  }): Promise<ImportedGiteaRepository | null>
  findImportedRepositoryForWorkspace(
    workspaceId: string,
    repositoryId: string,
  ): Promise<ImportedGiteaRepositoryIdentity | null>
}

export interface CollectingRepositorySnapshot {
  readonly id: string
  readonly repositoryId: string
  readonly integrationId: string | null
  readonly state: 'collecting' | 'complete' | 'failed' | 'cancelled'
  readonly capturedAt: string | null
  readonly capabilities: JobJsonValue
  readonly evidence: JobJsonValue
  readonly evidenceDigest: string | null
  readonly syncJobId: string | null
  readonly createdAt: string
}

export interface RepositorySnapshotCollectionStore {
  /**
   * Creates a collecting snapshot or returns the snapshot already bound to the
   * same sync job. Repository/integration ownership must be checked atomically.
   */
  beginCollection(request: {
    readonly workspaceId: string
    readonly repositoryId: string
    readonly integrationId: string
    readonly syncJobId: string | null
    readonly now?: Date
  }): Promise<CollectingRepositorySnapshot | null>
}

export interface GiteaRepositorySnapshotDependencies {
  readonly authorization: WorkspaceAuthorizationLookup
  readonly store: GiteaRepositoryImportStore
  readonly snapshots: RepositorySnapshotCollectionStore
  readonly jobs: JobStore
  readonly now: () => Date
}

export interface GiteaRepositoryActorRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
}

export interface ImportGiteaRepositoryRequest extends GiteaRepositoryActorRequest {
  readonly integrationId: string
  readonly repository: ExternalGiteaRepository
}

export interface RefreshGiteaRepositorySnapshotRequest extends GiteaRepositoryActorRequest {
  readonly repositoryId: string
  /** A caller-owned retry key. A new deliberate refresh uses a new key. */
  readonly idempotencyKey: string
}

export interface QueuedRepositorySnapshot {
  readonly repository: ImportedGiteaRepositoryIdentity
  readonly snapshot: CollectingRepositorySnapshot
  readonly job: JobRecord
  readonly repositoryCreated: boolean
  readonly jobCreated: boolean
}

function invalidInput(path: string, message: string): never {
  throw new DomainError(
    'gitea_repository_import_invalid',
    'Gitea repository import is invalid',
    { issues: [{ path, code: 'invalid', message, remediation: message }] },
  )
}

function boundedText(value: string, path: string, maximum: number): string {
  const normalized = value.trim()
  if (
    normalized.length === 0 ||
    normalized.length > maximum ||
    [...normalized].some((character) => character.charCodeAt(0) < 0x20)
  ) {
    invalidInput(path, `Use 1 to ${maximum} printable characters.`)
  }
  return normalized
}

function normalizedRepository(
  repository: ExternalGiteaRepository,
): ExternalGiteaRepository {
  return Object.freeze({
    externalId: boundedText(repository.externalId, '/externalId', 255),
    owner: boundedText(repository.owner, '/owner', 255),
    name: boundedText(repository.name, '/name', 255),
    defaultBranch:
      repository.defaultBranch === null
        ? null
        : boundedText(repository.defaultBranch, '/defaultBranch', 255),
    archived: repository.archived,
    private: repository.private,
    permissions: Object.freeze({
      pull: repository.permissions.pull,
      push: repository.permissions.push,
      admin: repository.permissions.admin,
    }),
  })
}

function digestIdempotency(parts: readonly string[]): string {
  return createHash('sha256')
    .update(parts.map((part) => `${part.length}:${part}`).join('|'))
    .digest('hex')
}

async function authorizeEditor(
  dependencies: GiteaRepositorySnapshotDependencies,
  request: GiteaRepositoryActorRequest,
): Promise<void> {
  await authorizeWorkspaceAction(dependencies.authorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action: 'write',
  })
}

async function requireEnabledIntegration(
  dependencies: GiteaRepositorySnapshotDependencies,
  workspaceId: string,
  integrationId: string,
): Promise<void> {
  const integration = await dependencies.store.findSafeForWorkspace(
    workspaceId,
    integrationId,
  )
  if (!integration) {
    throw new DomainError(
      'gitea_integration_not_found',
      'Gitea integration not found',
    )
  }
  if (integration.status === 'disabled') {
    throw new DomainError(
      'gitea_integration_disabled',
      'The Gitea integration is disabled',
    )
  }
}

async function queueSnapshot(
  dependencies: GiteaRepositorySnapshotDependencies,
  request: {
    readonly requestedBy: string
    readonly workspaceId: string
    readonly integrationId: string
    readonly repository: ImportedGiteaRepositoryIdentity
    readonly idempotencyKey: string
    readonly repositoryCreated: boolean
  },
): Promise<QueuedRepositorySnapshot> {
  const queuedAt = dependencies.now()
  const queued = await enqueueJob(dependencies.jobs, {
    workspaceId: request.workspaceId,
    type: GITEA_REPOSITORY_SNAPSHOT_JOB,
    idempotencyKey: request.idempotencyKey,
    payload: {
      schemaVersion: 1,
      workspaceId: request.workspaceId,
      integrationId: request.integrationId,
      repositoryId: request.repository.id,
      requestedBy: request.requestedBy,
      collectionMode: 'bounded-read-only',
      profileRevisionPolicy: 'create-initial-only',
    },
    maxAttempts: 3,
    availableAt: new Date(queuedAt.getTime() + 5_000),
  })
  const snapshot = await dependencies.snapshots.beginCollection({
    workspaceId: request.workspaceId,
    repositoryId: request.repository.id,
    integrationId: request.integrationId,
    syncJobId: queued.job.id,
    now: queuedAt,
  })
  if (!snapshot) {
    throw new DomainError(
      'repository_snapshot_target_not_found',
      'Repository snapshot target was not found',
    )
  }
  return {
    repository: request.repository,
    snapshot,
    job: queued.job,
    repositoryCreated: request.repositoryCreated,
    jobCreated: queued.created,
  }
}

export async function importGiteaRepository(
  dependencies: GiteaRepositorySnapshotDependencies,
  request: ImportGiteaRepositoryRequest,
): Promise<QueuedRepositorySnapshot> {
  await authorizeEditor(dependencies, request)
  await requireEnabledIntegration(
    dependencies,
    request.workspaceId,
    request.integrationId,
  )
  const repository = normalizedRepository(request.repository)
  const imported = await dependencies.store.importExternalRepository({
    workspaceId: request.workspaceId,
    integrationId: request.integrationId,
    repository,
    now: dependencies.now(),
  })
  if (!imported) {
    throw new DomainError(
      'gitea_integration_not_found',
      'Gitea integration not found',
    )
  }
  const { created, ...identity } = imported
  return queueSnapshot(dependencies, {
    requestedBy: request.actor!.userId,
    workspaceId: request.workspaceId,
    integrationId: request.integrationId,
    repository: identity,
    repositoryCreated: created,
    idempotencyKey: digestIdempotency([
      'gitea-import-v1',
      request.workspaceId,
      request.integrationId,
      repository.externalId,
    ]),
  })
}

export async function refreshGiteaRepositorySnapshot(
  dependencies: GiteaRepositorySnapshotDependencies,
  request: RefreshGiteaRepositorySnapshotRequest,
): Promise<QueuedRepositorySnapshot> {
  await authorizeEditor(dependencies, request)
  const refreshKey = boundedText(request.idempotencyKey, '/idempotencyKey', 128)
  const repository =
    await dependencies.store.findImportedRepositoryForWorkspace(
      request.workspaceId,
      request.repositoryId,
    )
  if (!repository) {
    throw new DomainError('repository_not_found', 'Repository not found')
  }
  await requireEnabledIntegration(
    dependencies,
    request.workspaceId,
    repository.integrationId,
  )
  return queueSnapshot(dependencies, {
    requestedBy: request.actor!.userId,
    workspaceId: request.workspaceId,
    integrationId: repository.integrationId,
    repository,
    repositoryCreated: false,
    idempotencyKey: digestIdempotency([
      'gitea-refresh-v1',
      request.workspaceId,
      repository.id,
      refreshKey,
    ]),
  })
}
