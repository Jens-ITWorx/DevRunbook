import { describe, expect, it, vi } from 'vitest'

import type { JobRecord } from '@devrunbook/application'
import {
  createRepositorySnapshotJobHandler,
  RepositorySnapshotSourceError,
  type RepositorySnapshotDependencies,
  type RepositorySnapshotPersistence,
  type RepositorySnapshotReader,
  type SnapshotCapability,
} from './repository-snapshot'

const ids = {
  job: '00000000-0000-4000-8000-000000000901',
  workspace: '00000000-0000-4000-8000-000000000902',
  repository: '00000000-0000-4000-8000-000000000903',
  integration: '00000000-0000-4000-8000-000000000904',
  snapshot: '00000000-0000-4000-8000-000000000905',
  user: '00000000-0000-4000-8000-000000000906',
  revision: '00000000-0000-4000-8000-000000000907',
}

function job(overrides: Partial<JobRecord> = {}): JobRecord {
  const timestamp = new Date('2026-07-27T12:00:00.000Z')
  return {
    id: ids.job,
    workspaceId: ids.workspace,
    type: 'gitea.repository-snapshot',
    state: 'running',
    idempotencyKey: 'repository-snapshot-1',
    payload: {
      schemaVersion: 1,
      workspaceId: ids.workspace,
      repositoryId: ids.repository,
      integrationId: ids.integration,
      requestedBy: ids.user,
      collectionMode: 'bounded-read-only',
      profileRevisionPolicy: 'create-initial-only',
    },
    progress: {},
    attemptCount: 1,
    maxAttempts: 3,
    leaseOwner: 'worker:lease',
    leaseExpiresAt: timestamp,
    availableAt: timestamp,
    startedAt: timestamp,
    finishedAt: null,
    errorCode: null,
    errorDetailRedacted: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  }
}

const supported: SnapshotCapability = {
  status: 'supported',
  checkedAt: '2026-07-27T12:00:00.000Z',
}

function reader(
  overrides: Partial<RepositorySnapshotReader> = {},
): RepositorySnapshotReader {
  const files: Record<string, string> = {
    'package.json': JSON.stringify({
      scripts: { test: '$(unsafe-command)', build: 'node build.js' },
      dependencies: { next: '15.0.0', react: '19.0.0' },
    }),
    'pnpm-lock.yaml': 'lockfileVersion: 9',
    'README.md': 'setup text that is untrusted and never executed',
  }
  return {
    getRepository: vi.fn(async () => ({
      id: '42',
      owner: 'devrunbook',
      name: 'platform',
      fullName: 'devrunbook/platform',
      defaultBranch: 'main',
      archived: false,
      private: true,
    })),
    getCapabilities: vi.fn(async () => ({
      branches: supported,
      tags: supported,
      releases: supported,
      contents: supported,
      'branch-protection': supported,
      workflows: supported,
    })),
    listTree: vi.fn<RepositorySnapshotReader['listTree']>(
      async (_repository, _ref, page = 1) =>
        page === 1
          ? [
              {
                path: 'src',
                kind: 'directory' as const,
                sha: 'd1',
                size: null,
              },
              {
                path: 'tests',
                kind: 'directory' as const,
                sha: 'd2',
                size: null,
              },
              ...Object.entries(files).map(([path, value]) => ({
                path,
                kind: 'file' as const,
                sha: `sha-${path}`,
                size: Buffer.byteLength(value),
              })),
            ]
          : [],
    ),
    getFile: vi.fn(async (_repository, _ref, path) => {
      const bytes = Buffer.from(files[path]!, 'utf8')
      return { path, sha: `sha-${path}`, size: bytes.byteLength, bytes }
    }),
    getBranches: vi.fn(async () => [
      { name: 'main', commitSha: 'abc123', protected: true },
    ]),
    getTags: vi.fn(async () => ['v2', 'v1']),
    getReleases: vi.fn(async () => ['v1']),
    getGovernanceEvidence: vi.fn(async () => ({ protected: true })),
    getWorkflowEvidence: vi.fn(async () => ({ workflows: 1 })),
    ...overrides,
  }
}

function dependencies(
  source = reader(),
  overrides: Partial<RepositorySnapshotDependencies> = {},
) {
  const completeCollection = vi.fn<
    RepositorySnapshotPersistence['completeCollection']
  >(async () => ({
    snapshotId: ids.snapshot,
    profileRevision: {
      id: ids.revision,
      revisionNumber: 1,
      contentDigest: 'a'.repeat(64),
    },
    findingCount: 1,
  }))
  const failCollection = vi.fn<RepositorySnapshotPersistence['failCollection']>(
    async () => true,
  )
  const resolveCollectionTarget = vi.fn<
    RepositorySnapshotPersistence['resolveCollectionTarget']
  >(async () => ({
    snapshotId: ids.snapshot,
    owner: 'devrunbook',
    name: 'platform',
  }))
  return {
    dependencies: {
      createReader: vi.fn(async () => source),
      persistence: {
        resolveCollectionTarget,
        completeCollection,
        failCollection,
      },
      now: () => new Date('2026-07-27T12:05:00.000Z'),
      ...overrides,
    } satisfies RepositorySnapshotDependencies,
    completeCollection,
    failCollection,
  }
}

const context = {
  signal: new AbortController().signal,
  heartbeat: vi.fn(async () => true),
}

describe('repository snapshot job handler', () => {
  it('retries when queue dispatch races the snapshot target binding', async () => {
    const fixture = dependencies()
    fixture.dependencies.persistence.resolveCollectionTarget = async () => null
    const handler = createRepositorySnapshotJobHandler(fixture.dependencies)
    await expect(handler(job(), context)).rejects.toMatchObject({
      code: 'repository_snapshot_target_pending',
    })
  })

  it('persists deterministic bounded evidence and never adopts manifest script text', async () => {
    const source = reader()
    const fixture = dependencies(source)
    const handler = createRepositorySnapshotJobHandler(fixture.dependencies)

    await expect(handler(job(), context)).resolves.toEqual({
      status: 'complete',
      snapshotId: ids.snapshot,
      findingCount: 1,
      profileRevisionId: ids.revision,
      inspectedFiles: 3,
      inspectedBytes: 179,
    })

    expect(fixture.completeCollection).toHaveBeenCalledOnce()
    const request = fixture.completeCollection.mock.calls[0]![0]
    const evidence = request.evidence as {
      collectionStatus: string
      files: readonly unknown[]
      proposedProfile: unknown
    }
    expect(request.profileRevisionPolicy).toBe('create-initial-only')
    expect(evidence.collectionStatus).toBe('complete')
    expect(request.evidence).not.toHaveProperty('rawContent')
    expect(evidence.files).toEqual([
      expect.objectContaining({ path: 'package.json' }),
      expect.objectContaining({ path: 'pnpm-lock.yaml' }),
      expect.objectContaining({ path: 'README.md' }),
    ])
    expect(evidence.proposedProfile).toEqual(request.profile)
    const profile = request.profile as {
      spec: {
        commands: readonly {
          command: string
          confirmed: boolean
          safeForAgentSuggestion: boolean
        }[]
      }
    }
    expect(profile.spec.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'pnpm test',
          confirmed: false,
          safeForAgentSuggestion: false,
        }),
      ]),
    )
    expect(JSON.stringify(request)).not.toContain('$(unsafe-command)')
    expect(source.getFile).toHaveBeenCalledTimes(3)
  })

  it('skips file analysis and cancels collection when preflight evidence is unchanged', async () => {
    const source = reader()
    const fixture = dependencies(source)
    const cancelUnchangedCollection = vi.fn(async () => true)
    const baseline = dependencies(source)
    await createRepositorySnapshotJobHandler(baseline.dependencies)(
      job(),
      context,
    )
    const evidence = baseline.completeCollection.mock.calls[0]![0].evidence as {
      preflightDigest: string
    }
    const treeCallsBeforePreflight = vi.mocked(source.listTree).mock.calls
      .length
    fixture.dependencies.persistence.getLastPreflightDigest = async () =>
      evidence.preflightDigest
    fixture.dependencies.persistence.cancelUnchangedCollection =
      cancelUnchangedCollection
    const result = await createRepositorySnapshotJobHandler(
      fixture.dependencies,
    )(job(), context)

    expect(result).toMatchObject({ status: 'unchanged', inspectedFiles: 0 })
    expect(cancelUnchangedCollection).toHaveBeenCalledOnce()
    expect(source.listTree).toHaveBeenCalledTimes(treeCallsBeforePreflight)
    expect(fixture.completeCollection).not.toHaveBeenCalled()
  })

  it('completes explicitly partial and accepts no automatic profile revision', async () => {
    const source = reader({
      getCapabilities: vi.fn<RepositorySnapshotReader['getCapabilities']>(
        async () => ({
          contents: supported,
          branches: {
            status: 'forbidden',
            checkedAt: '2026-07-27T12:00:00.000Z',
            errorCode: 'PERMISSION_MISSING',
          },
          tags: supported,
          releases: {
            status: 'unsupported',
            checkedAt: '2026-07-27T12:00:00.000Z',
          },
          'branch-protection': {
            status: 'forbidden',
            checkedAt: '2026-07-27T12:00:00.000Z',
          },
          workflows: supported,
        }),
      ),
    })
    const fixture = dependencies(source)
    fixture.completeCollection.mockResolvedValueOnce({
      snapshotId: ids.snapshot,
      profileRevision: null,
      findingCount: 2,
    })

    await expect(
      createRepositorySnapshotJobHandler(fixture.dependencies)(job(), context),
    ).resolves.toMatchObject({ status: 'partial', profileRevisionId: null })

    const request = fixture.completeCollection.mock.calls[0]![0]
    const evidence = request.evidence as { limitations: readonly string[] }
    expect(evidence.limitations).toEqual([
      'branch-protection',
      'branches',
      'releases',
    ])
    expect(request.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ruleId: 'REPO_SNAPSHOT_PARTIAL' }),
      ]),
    )
    expect(request.findings).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ruleId: 'REPO_NO_RELEASE_HISTORY' }),
      ]),
    )
  })

  it('skips sensitive paths and enforces both file-count and byte limits', async () => {
    const content = '12345678'
    const source = reader({
      listTree: vi.fn<RepositorySnapshotReader['listTree']>(
        async (_repository, _ref, page = 1) =>
          page === 1
            ? [
                { path: '.env', kind: 'file' as const, sha: 'a', size: 1 },
                {
                  path: 'private.pem',
                  kind: 'file' as const,
                  sha: 'b',
                  size: 1,
                },
                { path: 'README.md', kind: 'file' as const, sha: 'c', size: 8 },
                {
                  path: 'package.json',
                  kind: 'file' as const,
                  sha: 'd',
                  size: 8,
                },
              ]
            : [],
      ),
      getFile: vi.fn(async (_repository, _ref, path) => ({
        path,
        sha: path,
        size: 8,
        bytes: Buffer.from(content),
      })),
    })
    const fixture = dependencies(source, {
      limits: {
        maximumFiles: 2,
        maximumFileBytes: 8,
        maximumTotalBytes: 8,
        maximumTreePages: 2,
      },
    })

    await createRepositorySnapshotJobHandler(fixture.dependencies)(
      job(),
      context,
    )

    expect(source.getFile).toHaveBeenCalledOnce()
    expect(source.getFile).toHaveBeenCalledWith(
      { owner: 'devrunbook', name: 'platform' },
      'main',
      'package.json',
      8,
    )
    const request = fixture.completeCollection.mock.calls[0]![0]
    const evidence = request.evidence as { limitations: readonly string[] }
    expect(evidence.limitations).toEqual([
      'inspected-byte-limit',
      'inspected-file-count-limit',
    ])
    expect(JSON.stringify(request)).not.toContain('.env')
    expect(JSON.stringify(request)).not.toContain('private.pem')
  })

  it('retries safe transient source failures without prematurely failing the snapshot', async () => {
    const fixture = dependencies(reader(), {
      createReader: vi.fn(async () => {
        throw new RepositorySnapshotSourceError('RATE_LIMITED', true)
      }),
    })

    await expect(
      createRepositorySnapshotJobHandler(fixture.dependencies)(job(), context),
    ).rejects.toMatchObject({
      name: 'TransientJobError',
      code: 'repository_snapshot_rate_limited',
    })
    expect(fixture.failCollection).not.toHaveBeenCalled()
  })

  it('records only a safe code when the final source attempt fails', async () => {
    const fixture = dependencies(reader(), {
      createReader: vi.fn(async () => {
        throw new RepositorySnapshotSourceError('AUTH_INVALID', false)
      }),
    })

    await expect(
      createRepositorySnapshotJobHandler(fixture.dependencies)(
        job({ attemptCount: 3 }),
        context,
      ),
    ).rejects.toMatchObject({
      name: 'PermanentJobError',
      code: 'repository_snapshot_auth_invalid',
    })
    expect(fixture.failCollection).toHaveBeenCalledWith({
      workspaceId: ids.workspace,
      snapshotId: ids.snapshot,
      safeCode: 'AUTH_INVALID',
    })
  })

  it('rejects command-like and extra payload data before resolving a reader', async () => {
    const fixture = dependencies()
    await expect(
      createRepositorySnapshotJobHandler(fixture.dependencies)(
        job({
          payload: {
            schemaVersion: 1,
            workspaceId: ids.workspace,
            repositoryId: ids.repository,
            integrationId: ids.integration,
            requestedBy: ids.user,
            collectionMode: 'bounded-read-only',
            profileRevisionPolicy: 'create-initial-only',
            command: 'whoami',
          },
        }),
        context,
      ),
    ).rejects.toMatchObject({
      code: 'repository_snapshot_payload_invalid',
    })
    expect(fixture.dependencies.createReader).not.toHaveBeenCalled()
  })
})
