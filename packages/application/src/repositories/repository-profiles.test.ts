import {
  applyRepositoryProfileServerMetadata,
  digestRepositoryProfile,
  type RepositoryProfile,
} from '@devrunbook/repository-intel'
import { describe, expect, it, vi } from 'vitest'

import type {
  WorkspaceAuthorizationLookup,
  WorkspaceAuthorizationRecord,
  WorkspaceRole,
} from '../auth/workspace-authorization'
import {
  appendRepositoryProfileRevision,
  createManualRepository,
  exportCurrentRepositoryProfile,
  formatStrongProfileEtag,
  getCurrentRepositoryProfile,
  getRepository,
  listRepositories,
  parseStrongProfileEtag,
  type AppendRepositoryProfileRevisionStoreRequest,
  type CreateManualRepositoryStoreRequest,
  type RepositoryProfileRevision,
  type RepositoryStore,
  type RepositorySummary,
} from './repository-profiles'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'
const repositoryId = '00000000-0000-4000-8000-000000000003'
const digest = 'a'.repeat(64)

function authorizationRecord(
  workspaceRole: WorkspaceRole,
  overrides: Partial<WorkspaceAuthorizationRecord> = {},
): WorkspaceAuthorizationRecord {
  return {
    userId,
    workspaceId,
    workspaceRole,
    instanceRole: 'user',
    userStatus: 'active',
    ...overrides,
  }
}

class Authorization implements WorkspaceAuthorizationLookup {
  readonly findWorkspaceAuthorization = vi.fn(
    async (resolvedUserId: string, resolvedWorkspaceId: string) => {
      void resolvedUserId
      void resolvedWorkspaceId
      return this.record
    },
  )

  constructor(readonly record: WorkspaceAuthorizationRecord | null) {}
}

function profile(overrides: Partial<RepositoryProfile['metadata']> = {}) {
  return {
    apiVersion: 'devrunbook.io/v1alpha1',
    kind: 'RepositoryProfile',
    metadata: {
      name: 'Client supplied name',
      revision: 99,
      source: 'gitea',
      contentDigest: '0'.repeat(64),
      ...overrides,
    },
    spec: {
      repositoryType: 'single-app',
      defaultBranch: 'main',
      stack: {
        languages: ['TypeScript'],
        frameworks: ['Next.js'],
        packageManagers: ['pnpm'],
        databases: ['PostgreSQL'],
        deploymentTypes: ['Docker'],
        testFrameworks: ['Vitest'],
      },
      commands: [
        {
          id: 'test',
          role: 'unit-test',
          command: 'pnpm test && printf "$(inert)"',
          workingDirectory: '.',
          platform: 'any',
          shell: 'auto',
          source: 'manual',
          confirmed: true,
          safeForAgentSuggestion: true,
        },
      ],
      paths: {
        applicationRoots: ['apps/web'],
        testRoots: ['tests'],
        documentationRoots: ['docs'],
        generated: ['dist'],
        protected: ['runtime'],
        excluded: ['node_modules'],
      },
      policies: {
        preserveBackwardCompatibility: true,
        newDependencies: 'justify',
        gitWrite: 'none',
        migrations: 'reversible-only',
        documentationRequired: true,
        networkAccess: 'forbidden',
        productionDataAccess: 'forbidden',
      },
    },
  } satisfies RepositoryProfile
}

const repository: RepositorySummary = {
  id: repositoryId,
  displayName: 'Example repository',
  sourceType: 'manual',
  defaultBranch: 'main',
  archived: false,
  currentProfileRevision: 1,
  lastSnapshotAt: null,
  createdAt: '2026-07-27T00:00:00.000Z',
  updatedAt: '2026-07-27T00:00:00.000Z',
}

function revision(
  document = applyRepositoryProfileServerMetadata(profile(), 1),
) {
  return {
    id: '00000000-0000-4000-8000-000000000004',
    repositoryId,
    revisionNumber: document.metadata.revision,
    profile: document,
    contentDigest: document.metadata.contentDigest!,
    createdBy: userId,
    createdAt: '2026-07-27T00:00:00.000Z',
  } satisfies RepositoryProfileRevision
}

class MemoryStore implements RepositoryStore {
  readonly listForWorkspace = vi.fn<RepositoryStore['listForWorkspace']>(
    async () => ({ items: [repository], nextCursor: null }),
  )
  readonly findByIdForWorkspace = vi.fn<
    RepositoryStore['findByIdForWorkspace']
  >(async () => repository)
  readonly findCurrentProfileForWorkspace = vi.fn<
    RepositoryStore['findCurrentProfileForWorkspace']
  >(async () => revision())
  readonly createManualWithInitialProfile = vi.fn<
    RepositoryStore['createManualWithInitialProfile']
  >(async (request: CreateManualRepositoryStoreRequest) => ({
    repository,
    revision: revision(request.initialProfile),
  }))
  readonly appendImmutableRevision = vi.fn<
    RepositoryStore['appendImmutableRevision']
  >(async (request: AppendRepositoryProfileRevisionStoreRequest) => {
    void request
    return { revision: revision(), created: false }
  })
}

function dependencies(
  role: WorkspaceRole = 'owner',
  store = new MemoryStore(),
  authorization: WorkspaceAuthorizationRecord | null = authorizationRecord(
    role,
  ),
) {
  return {
    authorization: new Authorization(authorization),
    store,
    now: () => new Date('2026-07-27T12:34:56.000Z'),
  }
}

const actor = { userId }

describe('repository actor boundaries', () => {
  it('rejects unauthenticated calls before touching persistence', async () => {
    const target = dependencies()
    await expect(
      listRepositories(target, { actor: null, workspaceId }),
    ).rejects.toMatchObject({ code: 'authentication_required' })
    expect(target.store.listForWorkspace).not.toHaveBeenCalled()
  })

  it.each([
    ['no membership', null],
    ['disabled user', authorizationRecord('owner', { userStatus: 'disabled' })],
    ['admin without membership', null],
  ] as const)(
    'denies %s with the generic workspace boundary',
    async (_name, record) => {
      const target = dependencies('owner', new MemoryStore(), record)
      await expect(
        listRepositories(target, { actor, workspaceId }),
      ).rejects.toMatchObject({ code: 'workspace_access_denied' })
      expect(target.store.listForWorkspace).not.toHaveBeenCalled()
    },
  )

  it('allows viewers to use every read use case and export', async () => {
    const target = dependencies('viewer')

    await expect(
      listRepositories(target, { actor, workspaceId }),
    ).resolves.toMatchObject({ items: [repository] })
    await expect(
      getRepository(target, { actor, workspaceId, repositoryId }),
    ).resolves.toEqual(repository)
    await expect(
      getCurrentRepositoryProfile(target, {
        actor,
        workspaceId,
        repositoryId,
      }),
    ).resolves.toMatchObject({ revision: { repositoryId } })
    await expect(
      exportCurrentRepositoryProfile(target, {
        actor,
        workspaceId,
        repositoryId,
        format: 'json',
      }),
    ).resolves.toMatchObject({
      contentType: 'application/json',
      body: expect.stringContaining('RepositoryProfile'),
    })
  })

  it('denies viewer writes', async () => {
    const target = dependencies('viewer')
    await expect(
      createManualRepository(target, {
        actor,
        workspaceId,
        displayName: 'Example',
        profileDraft: profile(),
      }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
    await expect(
      appendRepositoryProfileRevision(target, {
        actor,
        workspaceId,
        repositoryId,
        expectedEtag: formatStrongProfileEtag(1, digest),
        profileDraft: profile(),
      }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
  })

  it.each(['editor', 'owner'] as const)(
    'allows %s repository writes',
    async (role) => {
      const target = dependencies(role)
      await expect(
        createManualRepository(target, {
          actor,
          workspaceId,
          displayName: 'Example',
          profileDraft: profile(),
        }),
      ).resolves.toMatchObject({ repository })
      await expect(
        appendRepositoryProfileRevision(target, {
          actor,
          workspaceId,
          repositoryId,
          expectedEtag: formatStrongProfileEtag(1, digest),
          profileDraft: profile(),
        }),
      ).resolves.toMatchObject({ created: false })
    },
  )
})

describe('repository application use cases', () => {
  it('passes atomic manual creation only server-owned identity and revision metadata', async () => {
    const target = dependencies('editor')
    const supplied = profile()

    await createManualRepository(target, {
      actor,
      workspaceId,
      displayName: '  Operator name  ',
      profileDraft: supplied,
    })

    expect(target.store.createManualWithInitialProfile).toHaveBeenCalledOnce()
    const request =
      target.store.createManualWithInitialProfile.mock.calls[0]![0]
    expect(request).toMatchObject({
      workspaceId,
      createdBy: userId,
      displayName: 'Operator name',
      defaultBranch: 'main',
      initialProfile: {
        metadata: {
          name: 'Operator name',
          source: 'manual',
          revision: 1,
          capturedAt: '2026-07-27T12:34:56.000Z',
        },
      },
    })
    expect(request.initialProfile.metadata.contentDigest).toBe(
      digestRepositoryProfile(request.initialProfile),
    )
    expect(request.initialProfile.spec.commands[0]?.command).toContain(
      '$(inert)',
    )
    expect(supplied.metadata).toMatchObject({
      revision: 99,
      source: 'gitea',
      contentDigest: '0'.repeat(64),
    })
  })

  it('preserves truthful imported provenance and its supplied capture time', async () => {
    const target = dependencies('editor')
    await createManualRepository(target, {
      actor,
      workspaceId,
      displayName: 'Imported repository',
      profileDraft: profile({
        source: 'imported',
        capturedAt: '2026-01-02T03:04:05.000Z',
      }),
    })

    const request =
      target.store.createManualWithInitialProfile.mock.calls[0]![0]
    expect(request.initialProfile.metadata).toMatchObject({
      source: 'imported',
      capturedAt: '2026-01-02T03:04:05.000Z',
    })
  })

  it('validates drafts without trusting their digest and strips server metadata before append', async () => {
    const target = dependencies('editor')
    await appendRepositoryProfileRevision(target, {
      actor,
      workspaceId,
      repositoryId,
      expectedEtag: formatStrongProfileEtag(1, digest),
      profileDraft: profile(),
    })

    const request = target.store.appendImmutableRevision.mock.calls[0]![0]
    expect(request.expected).toEqual({ revision: 1, contentDigest: digest })
    expect(request.validatedDraft.metadata).not.toHaveProperty('revision')
    expect(request.validatedDraft.metadata).not.toHaveProperty('contentDigest')
    expect(request.createdBy).toBe(userId)
  })

  it('returns structured validation issues and never calls stores for invalid drafts', async () => {
    const target = dependencies('editor')
    await expect(
      createManualRepository(target, {
        actor,
        workspaceId,
        displayName: 'Example',
        profileDraft: { kind: 'RepositoryProfile' },
      }),
    ).rejects.toMatchObject({
      code: 'repository_profile_invalid',
      details: {
        issues: expect.arrayContaining([
          expect.objectContaining({
            path: expect.any(String),
            remediation: expect.any(String),
          }),
        ]),
      },
    })
    expect(target.store.createManualWithInitialProfile).not.toHaveBeenCalled()
  })

  it('exports deterministic JSON and YAML with the current strong ETag', async () => {
    const target = dependencies('viewer')
    const json = await exportCurrentRepositoryProfile(target, {
      actor,
      workspaceId,
      repositoryId,
      format: 'json',
    })
    const yaml = await exportCurrentRepositoryProfile(target, {
      actor,
      workspaceId,
      repositoryId,
      format: 'yaml',
    })

    expect(json.contentType).toBe('application/json')
    expect(yaml.contentType).toBe('application/yaml')
    expect(json.body.endsWith('\n')).toBe(true)
    expect(yaml.body.endsWith('\n')).toBe(true)
    expect(json.etag).toBe(yaml.etag)
    expect(parseStrongProfileEtag(json.etag)).toEqual({
      revision: 1,
      contentDigest: revision().contentDigest,
    })
  })

  it.each(['identity', 'current profile', 'append target'] as const)(
    'uses one safe not-found error for a missing or cross-workspace %s',
    async (kind) => {
      const store = new MemoryStore()
      if (kind === 'identity')
        store.findByIdForWorkspace.mockResolvedValue(null)
      if (kind === 'current profile')
        store.findCurrentProfileForWorkspace.mockResolvedValue(null)
      if (kind === 'append target')
        store.appendImmutableRevision.mockResolvedValue(null)
      const target = dependencies('owner', store)
      const call =
        kind === 'identity'
          ? getRepository(target, { actor, workspaceId, repositoryId })
          : kind === 'current profile'
            ? getCurrentRepositoryProfile(target, {
                actor,
                workspaceId,
                repositoryId,
              })
            : appendRepositoryProfileRevision(target, {
                actor,
                workspaceId,
                repositoryId,
                expectedEtag: formatStrongProfileEtag(1, digest),
                profileDraft: profile(),
              })

      await expect(call).rejects.toMatchObject({
        code: 'repository_not_found',
        message: 'Repository not found',
        details: {},
      })
    },
  )
})

describe('strong repository profile ETags', () => {
  it('round-trips the exact governed representation', () => {
    const etag = `"profile:12:${digest}"`
    expect(parseStrongProfileEtag(etag)).toEqual({
      revision: 12,
      contentDigest: digest,
    })
    expect(formatStrongProfileEtag(12, digest)).toBe(etag)
  })

  it.each([
    '',
    `profile:1:${digest}`,
    `W/"profile:1:${digest}"`,
    `"profile:0:${digest}"`,
    `"profile:01:${digest}"`,
    `"profile:1:${'A'.repeat(64)}"`,
    `"profile:1:${'a'.repeat(63)}"`,
    `"other:1:${digest}"`,
    `"profile:9007199254740992:${digest}"`,
  ])('strictly rejects invalid ETag %s', (etag) => {
    expect(() => parseStrongProfileEtag(etag)).toThrowError(
      expect.objectContaining({ code: 'repository_profile_etag_invalid' }),
    )
  })
})
