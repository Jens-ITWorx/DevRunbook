import { describe, expect, it, vi } from 'vitest'

import type {
  ActorContext,
  SafeGiteaIntegration,
} from '@devrunbook/application'

import {
  handleCreateGiteaIntegration,
  handleDeleteGiteaIntegration,
  handleDiscoverGiteaRepositories,
  handleGetGiteaIntegration,
  handleImportGiteaRepository,
  handleListGiteaIntegrations,
  handleRotateGiteaSecret,
  handleTestGiteaIntegration,
  type GiteaIntegrationRouteDependencies,
} from './integration-http'

const integrationId = '00000000-0000-4000-8000-000000000001'
const actor: ActorContext = {
  userId: '00000000-0000-4000-8000-000000000002',
  instanceRole: 'user',
  workspaceId: '00000000-0000-4000-8000-000000000003',
  workspaceRole: 'owner',
}

function integration(): SafeGiteaIntegration {
  return {
    id: integrationId,
    workspaceId: actor.workspaceId,
    displayName: 'Primary Gitea',
    baseUrl: 'https://git.example.test',
    status: 'healthy',
    capabilities: { 'repository-list': 'supported' },
    serverVersion: '1.24.7',
    remoteIdentity: { id: '4', login: 'owner' },
    healthCode: null,
    lastCheckedAt: '2026-07-27T10:00:00.000Z',
    secretLastFour: 'cdef',
    createdAt: '2026-07-27T10:00:00.000Z',
    updatedAt: '2026-07-27T10:00:00.000Z',
  }
}

function dependencies(): GiteaIntegrationRouteDependencies {
  return {
    publicBaseUrl: 'https://runbooks.example.test',
    resolveContext: vi.fn(async () => actor),
    service: {
      list: vi.fn(async () => [integration()]),
      get: vi.fn(async () => integration()),
      create: vi.fn(async () => integration()),
      test: vi.fn(async () => ({
        normalizedBaseUrl: 'https://git.example.test',
        status: 'healthy' as const,
        serverVersion: '1.24.7',
        remoteIdentity: { id: '4', login: 'owner' },
        capabilities: { 'repository-list': 'supported' as const },
        healthCode: null,
        warnings: [],
      })),
      discover: vi.fn(async () => ({
        items: [
          {
            externalId: '42',
            owner: 'team',
            name: 'service',
            defaultBranch: 'main',
            archived: false,
            private: true,
            permissions: { pull: true, push: false, admin: false },
          },
        ],
        nextCursor: null,
      })),
      importRepository: vi.fn(async () => ({
        repositoryId: '00000000-0000-4000-8000-000000000010',
        snapshotId: '00000000-0000-4000-8000-000000000011',
        jobId: '00000000-0000-4000-8000-000000000012',
      })),
      rotate: vi.fn(async () => integration()),
      delete: vi.fn(async () => undefined),
    },
  }
}

function mutationRequest(
  path: string,
  body?: unknown,
  headers?: Readonly<Record<string, string>>,
) {
  return new Request(`https://runbooks.example.test${path}`, {
    method: 'POST',
    headers: {
      origin: 'https://runbooks.example.test',
      'content-type': 'application/json',
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

describe('Gitea HTTP boundary', () => {
  it('returns only safe integration projections for list and detail', async () => {
    const deps = dependencies()
    const unsafe = {
      ...integration(),
      token: 'must-not-leak',
      secret: { ciphertext: 'must-not-leak' },
    }
    vi.mocked(deps.service.list).mockResolvedValue([unsafe])
    vi.mocked(deps.service.get).mockResolvedValue(unsafe)

    const list = await handleListGiteaIntegrations(
      new Request('https://runbooks.example.test/api/v1/integrations/gitea'),
      deps,
    )
    const detail = await handleGetGiteaIntegration(
      new Request(
        `https://runbooks.example.test/api/v1/integrations/gitea/${integrationId}`,
      ),
      integrationId,
      deps,
    )
    expect(await list.text()).not.toMatch(/must-not-leak|ciphertext|token/u)
    expect(await detail.text()).not.toMatch(/must-not-leak|ciphertext|token/u)
    expect(list.headers.get('cache-control')).toBe('no-store')
  })

  it('accepts an exact same-origin create body but never reflects the token', async () => {
    const deps = dependencies()
    const response = await handleCreateGiteaIntegration(
      mutationRequest('/api/v1/integrations/gitea', {
        displayName: 'Primary Gitea',
        baseUrl: 'https://git.example.test',
        token: 'top-secret-token',
        requestTimeoutMs: 12_000,
      }),
      deps,
    )
    expect(response.status).toBe(201)
    expect(await response.text()).not.toContain('top-secret-token')
    expect(deps.service.create).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({ token: 'top-secret-token' }),
    )
  })

  it('rejects cross-origin, unsupported fields and oversized bodies safely', async () => {
    const deps = dependencies()
    const crossOrigin = await handleCreateGiteaIntegration(
      mutationRequest(
        '/api/v1/integrations/gitea',
        { displayName: 'x', baseUrl: 'https://git.test', token: 'secret' },
        { origin: 'https://attacker.test' },
      ),
      deps,
    )
    expect(crossOrigin.status).toBe(403)

    const unsupported = await handleCreateGiteaIntegration(
      mutationRequest('/api/v1/integrations/gitea', {
        displayName: 'x',
        baseUrl: 'https://git.test',
        token: 'secret',
        admin: true,
      }),
      deps,
    )
    expect(unsupported.status).toBe(422)
    expect(await unsupported.text()).not.toContain('secret')

    const oversized = await handleCreateGiteaIntegration(
      mutationRequest(
        '/api/v1/integrations/gitea',
        { displayName: 'x', baseUrl: 'https://git.test', token: 'secret' },
        { 'content-length': '20000' },
      ),
      deps,
    )
    expect(oversized.status).toBe(413)
  })

  it('projects connection test state and validates discovery query bounds', async () => {
    const deps = dependencies()
    const tested = await handleTestGiteaIntegration(
      mutationRequest(`/api/v1/integrations/gitea/${integrationId}/test`),
      integrationId,
      deps,
    )
    expect(tested.status).toBe(200)
    expect(await tested.json()).toMatchObject({
      status: 'healthy',
      capabilities: { 'repository-list': 'supported' },
    })

    const discovered = await handleDiscoverGiteaRepositories(
      new Request(
        `https://runbooks.example.test/api/v1/integrations/gitea/${integrationId}/repositories?limit=50`,
      ),
      integrationId,
      deps,
    )
    expect(discovered.status).toBe(200)
    expect(await discovered.json()).toMatchObject({
      items: [{ externalId: '42', permissions: { pull: true } }],
    })

    const invalid = await handleDiscoverGiteaRepositories(
      new Request(
        `https://runbooks.example.test/api/v1/integrations/gitea/${integrationId}/repositories?limit=101`,
      ),
      integrationId,
      deps,
    )
    expect(invalid.status).toBe(422)
  })

  it('rotates write-only credentials and protects deletion with same-origin handling', async () => {
    const deps = dependencies()
    const rotated = await handleRotateGiteaSecret(
      mutationRequest(
        `/api/v1/integrations/gitea/${integrationId}/rotate-secret`,
        { token: 'replacement-secret' },
      ),
      integrationId,
      deps,
    )
    expect(rotated.status).toBe(200)
    expect(await rotated.text()).not.toContain('replacement-secret')

    const deleted = await handleDeleteGiteaIntegration(
      new Request(
        `https://runbooks.example.test/api/v1/integrations/gitea/${integrationId}`,
        {
          method: 'DELETE',
          headers: { origin: 'https://runbooks.example.test' },
        },
      ),
      integrationId,
      deps,
    )
    expect(deleted.status).toBe(204)
  })

  it('imports an exact opaque repository identity with a safe accepted response', async () => {
    const deps = dependencies()
    vi.mocked(deps.service.importRepository!).mockResolvedValue({
      repositoryId: '00000000-0000-4000-8000-000000000010',
      snapshotId: '00000000-0000-4000-8000-000000000011',
      jobId: '00000000-0000-4000-8000-000000000012',
      token: 'must-not-leak',
    } as Awaited<ReturnType<NonNullable<typeof deps.service.importRepository>>>)
    const imported = await handleImportGiteaRepository(
      mutationRequest(
        `/api/v1/integrations/gitea/${integrationId}/repositories/import`,
        { externalId: '42' },
      ),
      integrationId,
      deps,
    )
    expect(imported.status).toBe(202)
    expect(imported.headers.get('cache-control')).toBe('no-store')
    const responseBody = await imported.json()
    expect(responseBody).toEqual({
      repositoryId: '00000000-0000-4000-8000-000000000010',
      snapshotId: '00000000-0000-4000-8000-000000000011',
      jobId: '00000000-0000-4000-8000-000000000012',
    })
    expect(JSON.stringify(responseBody)).not.toContain('must-not-leak')
    expect(deps.service.importRepository).toHaveBeenCalledWith(
      actor,
      integrationId,
      '42',
    )
  })

  it('rejects unsafe repository import requests before invoking the service', async () => {
    const deps = dependencies()
    const crossOrigin = await handleImportGiteaRepository(
      mutationRequest(
        `/api/v1/integrations/gitea/${integrationId}/repositories/import`,
        { externalId: '42' },
        { origin: 'https://attacker.test' },
      ),
      integrationId,
      deps,
    )
    const unsupported = await handleImportGiteaRepository(
      mutationRequest(
        `/api/v1/integrations/gitea/${integrationId}/repositories/import`,
        { externalId: '42', owner: 'team' },
      ),
      integrationId,
      deps,
    )
    const oversized = await handleImportGiteaRepository(
      mutationRequest(
        `/api/v1/integrations/gitea/${integrationId}/repositories/import`,
        { externalId: '42' },
        { 'content-length': '20000' },
      ),
      integrationId,
      deps,
    )
    expect(crossOrigin.status).toBe(403)
    expect(unsupported.status).toBe(422)
    expect(oversized.status).toBe(413)
    expect(deps.service.importRepository).not.toHaveBeenCalled()
  })
})
