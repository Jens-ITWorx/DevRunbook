import type {
  ActorContext,
  RepositoryProfileRevisionResult,
  RepositorySummary,
} from '@devrunbook/application'
import { describe, expect, it, vi } from 'vitest'

import {
  handleCreateRepository,
  handleExportRepositoryProfile,
  handleGetRepository,
  handleGetRepositoryProfile,
  handleListRepositories,
  handlePutRepositoryProfile,
  type RepositoryHttpService,
  type RepositoryRouteDependencies,
} from './repository-http'

const repositoryId = '00000000-0000-4000-8000-000000000003'
const digest = 'a'.repeat(64)
const etag = `"profile:1:${digest}"`
const actor: ActorContext = {
  userId: '00000000-0000-4000-8000-000000000001',
  instanceRole: 'user',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  workspaceRole: 'owner',
}
const profile = {
  apiVersion: 'devrunbook.io/v1alpha1',
  kind: 'RepositoryProfile',
  metadata: {
    name: 'Example repository',
    revision: 1,
    source: 'manual',
    contentDigest: digest,
  },
  spec: {
    repositoryType: 'single-app',
    stack: {
      languages: [],
      frameworks: [],
      packageManagers: [],
      databases: [],
      deploymentTypes: [],
      testFrameworks: [],
    },
    commands: [],
    paths: {
      applicationRoots: ['src'],
      testRoots: ['test'],
      documentationRoots: ['docs'],
      generated: ['dist'],
      protected: ['.github'],
      excluded: ['node_modules'],
    },
    policies: {
      preserveBackwardCompatibility: true,
      newDependencies: 'justify',
      gitWrite: 'none',
      migrations: 'plan-only',
      documentationRequired: true,
      networkAccess: 'forbidden',
      productionDataAccess: 'forbidden',
    },
  },
} as const
const repository: RepositorySummary = {
  id: repositoryId,
  displayName: 'Example repository',
  sourceType: 'manual',
  defaultBranch: null,
  archived: false,
  currentProfileRevision: 1,
  lastSnapshotAt: null,
  createdAt: '2026-07-27T00:00:00.000Z',
  updatedAt: '2026-07-27T00:00:00.000Z',
}
const revision = {
  id: '00000000-0000-4000-8000-000000000004',
  repositoryId,
  revisionNumber: 1,
  profile,
  contentDigest: digest,
  createdBy: actor.userId,
  createdAt: '2026-07-27T00:00:00.000Z',
} as RepositoryProfileRevisionResult['revision']

function service(): RepositoryHttpService {
  return {
    list: vi.fn(async () => ({ items: [repository], nextCursor: null })),
    get: vi.fn(async () => repository),
    create: vi.fn(async () => ({ repository, revision, etag })),
    getProfile: vi.fn(async () => ({ revision, etag })),
    putProfile: vi.fn(async () => ({ revision, etag, created: true })),
    exportProfile: vi.fn(async (_actor, _id, format) => {
      const contentType: 'application/json' | 'application/yaml' =
        format === 'json' ? 'application/json' : 'application/yaml'
      return {
        contentType,
        body: format === 'json' ? '{}\n' : 'kind: RepositoryProfile\n',
        etag,
      }
    }),
  }
}

function dependencies(
  overrides: Partial<RepositoryRouteDependencies> = {},
): RepositoryRouteDependencies {
  return {
    publicBaseUrl: 'https://devrunbook.example',
    resolveContext: vi.fn(async () => actor),
    service: service(),
    ...overrides,
  }
}

function mutationRequest(
  path: string,
  method: 'POST' | 'PUT',
  body: string | ArrayBuffer,
  headers: Record<string, string> = {},
) {
  return new Request(`https://devrunbook.example${path}`, {
    method,
    body,
    headers: {
      origin: 'https://devrunbook.example',
      'content-type': 'application/json',
      ...headers,
    },
  })
}

async function error(response: Response) {
  return (await response.json()) as {
    error: { code: string; requestId: string; details?: unknown[] }
  }
}

describe('repository HTTP boundary', () => {
  it('authenticates before parsing a strict bounded list query', async () => {
    const deps = dependencies()
    const response = await handleListRepositories(
      new Request(
        'https://devrunbook.example/api/v1/repositories?limit=25&source=manual&archived=false&q=Example',
      ),
      deps,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(deps.resolveContext).toHaveBeenCalledOnce()
    expect(deps.service.list).toHaveBeenCalledWith(actor, {
      limit: 25,
      source: 'manual',
      archived: false,
      q: 'Example',
    })

    const invalid = await handleListRepositories(
      new Request(
        'https://devrunbook.example/api/v1/repositories?limit=1&limit=2',
      ),
      deps,
    )
    expect(invalid.status).toBe(422)
    expect((await error(invalid)).error.code).toBe('repository_query_invalid')
  })

  it('returns the exact create envelope and rejects duplicate JSON keys', async () => {
    const deps = dependencies()
    const response = await handleCreateRepository(
      mutationRequest(
        '/api/v1/repositories',
        'POST',
        JSON.stringify({
          displayName: 'Example',
          initialProfile: {
            ...profile,
            metadata: { ...profile.metadata, source: 'gitea' },
          },
        }),
      ),
      deps,
    )
    expect(response.status).toBe(201)
    expect(response.headers.get('etag')).toBe(etag)
    expect(deps.service.create).toHaveBeenCalledWith(
      actor,
      'Example',
      expect.objectContaining({
        metadata: expect.objectContaining({ source: 'manual' }),
      }),
    )
    expect(await response.json()).toEqual({
      repository,
      currentProfile: {
        repositoryId,
        revision: 1,
        contentDigest: digest,
        createdAt: revision.createdAt,
        profile,
      },
    })

    const duplicate = await handleCreateRepository(
      mutationRequest(
        '/api/v1/repositories',
        'POST',
        '{"displayName":"Example","initialProfile":{"kind":"one","kind":"two"}}',
      ),
      deps,
    )
    expect(duplicate.status).toBe(422)
    expect((await error(duplicate)).error.code).toBe(
      'repository_profile_invalid',
    )
  })

  it('imports raw JSON and YAML profiles atomically with imported provenance', async () => {
    const jsonDependencies = dependencies()
    const rawJson = {
      ...profile,
      metadata: { ...profile.metadata, name: 'JSON import', source: 'manual' },
    }
    const jsonResponse = await handleCreateRepository(
      mutationRequest('/api/v1/repositories', 'POST', JSON.stringify(rawJson)),
      jsonDependencies,
    )
    expect(jsonResponse.status).toBe(201)
    expect(jsonDependencies.service.create).toHaveBeenCalledWith(
      actor,
      'JSON import',
      expect.objectContaining({
        metadata: expect.objectContaining({ source: 'imported' }),
      }),
    )

    const yamlDependencies = dependencies()
    const yamlResponse = await handleCreateRepository(
      mutationRequest(
        '/api/v1/repositories',
        'POST',
        [
          'apiVersion: devrunbook.io/v1alpha1',
          'kind: RepositoryProfile',
          'metadata:',
          '  name: YAML import',
          '  revision: 1',
          '  source: manual',
          'spec: {}',
          '',
        ].join('\n'),
        { 'content-type': 'application/yaml' },
      ),
      yamlDependencies,
    )
    expect(yamlResponse.status).toBe(201)
    expect(yamlDependencies.service.create).toHaveBeenCalledWith(
      actor,
      'YAML import',
      expect.objectContaining({
        metadata: expect.objectContaining({ source: 'imported' }),
      }),
    )
  })

  it('requires an exact same-origin header for mutations', async () => {
    const request = mutationRequest('/api/v1/repositories', 'POST', '{}', {
      origin: 'https://attacker.example',
    })
    const response = await handleCreateRepository(request, dependencies())
    expect(response.status).toBe(403)
    expect((await error(response)).error.code).toBe('invalid_origin')
  })

  it('returns indistinguishable not-found responses for invalid and absent ids', async () => {
    const invalid = await handleGetRepository(
      new Request('https://devrunbook.example/api/v1/repositories/not-a-uuid'),
      'not-a-uuid',
      dependencies(),
    )
    const absentService = service()
    absentService.get = vi.fn(async () => {
      throw {
        code: 'repository_not_found',
        message: 'Repository not found',
      }
    })
    const absent = await handleGetRepository(
      new Request(
        `https://devrunbook.example/api/v1/repositories/${repositoryId}`,
      ),
      repositoryId,
      dependencies({ service: absentService }),
    )
    expect(invalid.status).toBe(404)
    expect(absent.status).toBe(404)
    expect((await error(invalid)).error.code).toBe('repository_not_found')
    expect((await error(absent)).error.code).toBe('repository_not_found')
  })

  it('serves an immutable profile envelope with its strong ETag', async () => {
    const response = await handleGetRepositoryProfile(
      new Request(
        `https://devrunbook.example/api/v1/repositories/${repositoryId}/profile`,
      ),
      repositoryId,
      dependencies(),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('etag')).toBe(etag)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toMatchObject({ repositoryId, revision: 1 })
  })

  it('enforces If-Match before profile parsing and reports safe conflicts', async () => {
    const missing = await handlePutRepositoryProfile(
      mutationRequest(
        `/api/v1/repositories/${repositoryId}/profile`,
        'PUT',
        JSON.stringify(profile),
      ),
      repositoryId,
      dependencies(),
    )
    expect(missing.status).toBe(428)

    const conflictService = service()
    const conflictError = Object.assign(new Error('sensitive internal text'), {
      code: 'repository_profile_conflict',
      details: {
        currentRevision: 2,
        currentEtag: `"profile:2:${'b'.repeat(64)}"`,
        recovery: 'reload-and-review',
        secret: 'not exposed',
      },
    })
    conflictService.putProfile = vi.fn(async () => {
      throw conflictError
    })
    const conflict = await handlePutRepositoryProfile(
      mutationRequest(
        `/api/v1/repositories/${repositoryId}/profile`,
        'PUT',
        JSON.stringify(profile),
        { 'if-match': etag },
      ),
      repositoryId,
      dependencies({ service: conflictService }),
    )
    expect(conflict.status).toBe(409)
    const body = await conflict.text()
    expect(body).toContain('reload-and-review')
    expect(body).not.toContain('sensitive internal text')
    expect(body).not.toContain('not exposed')
  })

  it('bounds streamed profile bodies to one MiB', async () => {
    const response = await handlePutRepositoryProfile(
      mutationRequest(
        `/api/v1/repositories/${repositoryId}/profile`,
        'PUT',
        new Uint8Array(1_048_577).buffer,
        { 'if-match': etag },
      ),
      repositoryId,
      dependencies(),
    )
    expect(response.status).toBe(422)
    expect((await error(response)).error.code).toBe(
      'repository_profile_too_large',
    )
  })

  it('exports deterministic JSON or YAML with fixed safe filenames', async () => {
    const yaml = await handleExportRepositoryProfile(
      new Request(
        `https://devrunbook.example/api/v1/repositories/${repositoryId}/profile/export`,
      ),
      repositoryId,
      dependencies(),
    )
    expect(yaml.headers.get('content-disposition')).toBe(
      'attachment; filename="repository-profile.yaml"',
    )
    expect(yaml.headers.get('etag')).toBe(etag)

    const invalid = await handleExportRepositoryProfile(
      new Request(
        `https://devrunbook.example/api/v1/repositories/${repositoryId}/profile/export?format=xml`,
      ),
      repositoryId,
      dependencies(),
    )
    expect(invalid.status).toBe(422)
  })

  it('never reflects unknown service errors', async () => {
    const unavailable = service()
    unavailable.list = vi.fn(async () => {
      throw new Error('postgres://user:secret@database/private')
    })
    const response = await handleListRepositories(
      new Request('https://devrunbook.example/api/v1/repositories'),
      dependencies({ service: unavailable }),
    )
    expect(response.status).toBe(503)
    const body = await response.text()
    expect(body).not.toContain('secret')
    expect(JSON.parse(body).error.requestId).toMatch(/^[0-9a-f-]{36}$/u)
  })
})
