import { describe, expect, it, vi } from 'vitest'

import type { WorkspaceAuthorizationLookup } from '../auth/workspace-authorization'
import type { JobRecord, JobStore } from '../jobs/job-queue'
import type { SafeGiteaIntegration } from './gitea-connections'
import {
  GITEA_REPOSITORY_SNAPSHOT_JOB,
  importGiteaRepository,
  refreshGiteaRepositorySnapshot,
  type CollectingRepositorySnapshot,
  type GiteaRepositoryImportStore,
  type GiteaRepositorySnapshotDependencies,
  type ImportedGiteaRepository,
} from './gitea-repository-import'

const workspaceId = '00000000-0000-4000-8000-000000000001'
const integrationId = '00000000-0000-4000-8000-000000000002'
const repositoryId = '00000000-0000-4000-8000-000000000003'
const jobId = '00000000-0000-4000-8000-000000000004'
const snapshotId = '00000000-0000-4000-8000-000000000005'
const now = new Date('2026-07-27T12:00:00.000Z')

function authorization(
  role: 'viewer' | 'editor' | 'owner',
): WorkspaceAuthorizationLookup {
  return {
    async findWorkspaceAuthorization(userId, requestedWorkspaceId) {
      return requestedWorkspaceId === workspaceId
        ? {
            userId,
            workspaceId,
            instanceRole: 'user',
            workspaceRole: role,
            userStatus: 'active',
          }
        : null
    },
  }
}

function integration(
  status: SafeGiteaIntegration['status'] = 'healthy',
): SafeGiteaIntegration {
  return {
    id: integrationId,
    workspaceId,
    displayName: 'Primary Gitea',
    baseUrl: 'https://git.example.test',
    status,
    capabilities: { 'repository-list': 'supported' },
    serverVersion: '1.24.7',
    remoteIdentity: { id: '7', login: 'devrunbook' },
    healthCode: null,
    lastCheckedAt: now.toISOString(),
    secretLastFour: 'cret',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  }
}

function imported(created = true): ImportedGiteaRepository {
  return {
    id: repositoryId,
    workspaceId,
    integrationId,
    externalId: '42',
    owner: 'acme',
    name: 'console',
    displayName: 'acme/console',
    defaultBranch: 'main',
    archived: false,
    created,
  }
}

function job(): JobRecord {
  return {
    id: jobId,
    workspaceId,
    type: GITEA_REPOSITORY_SNAPSHOT_JOB,
    state: 'queued',
    idempotencyKey: 'digest',
    payload: {},
    progress: {},
    attemptCount: 0,
    maxAttempts: 3,
    leaseOwner: null,
    leaseExpiresAt: null,
    availableAt: now,
    startedAt: null,
    finishedAt: null,
    errorCode: null,
    errorDetailRedacted: null,
    createdAt: now,
    updatedAt: now,
  }
}

function snapshot(): CollectingRepositorySnapshot {
  return {
    id: snapshotId,
    repositoryId,
    integrationId,
    state: 'collecting',
    capturedAt: null,
    capabilities: {},
    evidence: {},
    evidenceDigest: null,
    syncJobId: jobId,
    createdAt: now.toISOString(),
  }
}

function dependencies(
  role: 'viewer' | 'editor' | 'owner' = 'editor',
): GiteaRepositorySnapshotDependencies & {
  store: GiteaRepositoryImportStore & {
    importExternalRepository: ReturnType<typeof vi.fn>
  }
  jobs: JobStore & { enqueue: ReturnType<typeof vi.fn> }
  snapshots: {
    beginCollection: ReturnType<typeof vi.fn>
  }
} {
  const repository = imported()
  return {
    authorization: authorization(role),
    store: {
      findSafeForWorkspace: vi.fn(async () => integration()),
      importExternalRepository: vi.fn(async () => repository),
      findImportedRepositoryForWorkspace: vi.fn(async () => ({
        id: repository.id,
        workspaceId: repository.workspaceId,
        integrationId: repository.integrationId,
        externalId: repository.externalId,
        owner: repository.owner,
        name: repository.name,
        displayName: repository.displayName,
        defaultBranch: repository.defaultBranch,
        archived: repository.archived,
      })),
    },
    jobs: {
      enqueue: vi.fn(async (request) => ({
        job: { ...job(), idempotencyKey: request.idempotencyKey },
        created: true,
      })),
      claim: vi.fn(),
      heartbeat: vi.fn(),
      succeed: vi.fn(),
      retry: vi.fn(),
      fail: vi.fn(),
      findForWorkspace: vi.fn(),
    },
    snapshots: { beginCollection: vi.fn(async () => snapshot()) },
    now: () => now,
  }
}

const selectedRepository = {
  externalId: '42',
  owner: 'acme',
  name: 'console',
  defaultBranch: 'main',
  archived: false,
  private: true,
  permissions: { pull: true, push: false, admin: false },
} as const

describe('Gitea repository import and snapshot orchestration', () => {
  it('imports identity and queues only a governed read-only snapshot payload', async () => {
    const adapter = dependencies()
    const result = await importGiteaRepository(adapter, {
      actor: { userId: 'operator' },
      workspaceId,
      integrationId,
      repository: selectedRepository,
    })

    expect(result).toMatchObject({
      repositoryCreated: true,
      jobCreated: true,
      snapshot: { state: 'collecting', syncJobId: jobId },
    })
    expect(adapter.jobs.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: GITEA_REPOSITORY_SNAPSHOT_JOB,
        availableAt: new Date(now.getTime() + 5_000),
        payload: {
          schemaVersion: 1,
          workspaceId,
          integrationId,
          repositoryId,
          requestedBy: 'operator',
          collectionMode: 'bounded-read-only',
          profileRevisionPolicy: 'create-initial-only',
        },
      }),
    )
    expect(JSON.stringify(adapter.jobs.enqueue.mock.calls)).not.toContain(
      'command',
    )
  })

  it('uses stable import idempotency and binds the collecting snapshot to the job', async () => {
    const adapter = dependencies()
    await importGiteaRepository(adapter, {
      actor: { userId: 'operator' },
      workspaceId,
      integrationId,
      repository: selectedRepository,
    })
    await importGiteaRepository(adapter, {
      actor: { userId: 'operator' },
      workspaceId,
      integrationId,
      repository: selectedRepository,
    })

    expect(adapter.jobs.enqueue.mock.calls[0]![0].idempotencyKey).toBe(
      adapter.jobs.enqueue.mock.calls[1]![0].idempotencyKey,
    )
    expect(adapter.snapshots.beginCollection).toHaveBeenCalledWith({
      workspaceId,
      repositoryId,
      integrationId,
      syncJobId: jobId,
      now,
    })
  })

  it('requires editor access before touching integration or job state', async () => {
    const adapter = dependencies('viewer')
    await expect(
      importGiteaRepository(adapter, {
        actor: { userId: 'viewer' },
        workspaceId,
        integrationId,
        repository: selectedRepository,
      }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
    expect(adapter.store.importExternalRepository).not.toHaveBeenCalled()
    expect(adapter.jobs.enqueue).not.toHaveBeenCalled()
  })

  it('queues explicit refresh without mutating a profile revision', async () => {
    const adapter = dependencies()
    await refreshGiteaRepositorySnapshot(adapter, {
      actor: { userId: 'operator' },
      workspaceId,
      repositoryId,
      idempotencyKey: 'refresh-button-1',
    })

    expect(adapter.jobs.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          repositoryId,
          profileRevisionPolicy: 'create-initial-only',
        }),
      }),
    )
    expect(adapter.store.importExternalRepository).not.toHaveBeenCalled()
  })

  it('rejects disabled integrations and invalid refresh keys safely', async () => {
    const adapter = dependencies()
    adapter.store.findSafeForWorkspace = vi.fn(async () =>
      integration('disabled'),
    )
    await expect(
      importGiteaRepository(adapter, {
        actor: { userId: 'operator' },
        workspaceId,
        integrationId,
        repository: selectedRepository,
      }),
    ).rejects.toMatchObject({ code: 'gitea_integration_disabled' })

    const enabled = dependencies()
    await expect(
      refreshGiteaRepositorySnapshot(enabled, {
        actor: { userId: 'operator' },
        workspaceId,
        repositoryId,
        idempotencyKey: ' ',
      }),
    ).rejects.toMatchObject({ code: 'gitea_repository_import_invalid' })
    expect(enabled.jobs.enqueue).not.toHaveBeenCalled()
  })
})
