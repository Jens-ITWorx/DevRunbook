import { describe, expect, it, vi } from 'vitest'

import type { ActorContext } from '@devrunbook/application'

import {
  handleRepositoryRefresh,
  type RepositoryRefreshDependencies,
} from './repository-refresh-http'

const actor: ActorContext = {
  userId: '00000000-0000-4000-8000-000000000001',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  workspaceRole: 'owner',
  instanceRole: 'user',
}
const repositoryId = '00000000-0000-4000-8000-000000000003'

function dependencies(): RepositoryRefreshDependencies {
  return {
    publicBaseUrl: 'https://runbooks.example.test',
    resolveContext: vi.fn(async () => actor),
    service: {
      refreshRepository: vi.fn(async () => ({ jobId: 'job-one' })),
      refreshAllRepositories: vi.fn(async () => ({ count: 2 })),
    },
  }
}

function request(path: string, key = 'refresh-attempt-one') {
  return new Request(`https://runbooks.example.test${path}`, {
    method: 'POST',
    headers: {
      origin: 'https://runbooks.example.test',
      'idempotency-key': key,
    },
  })
}

describe('repository refresh HTTP boundary', () => {
  it('queues a bounded per-project refresh and refresh-all request', async () => {
    const ports = dependencies()
    const one = await handleRepositoryRefresh(
      request(`/api/v1/repositories/${repositoryId}/refresh`),
      repositoryId,
      ports,
    )
    const all = await handleRepositoryRefresh(
      request('/api/v1/repositories/refresh'),
      null,
      ports,
    )
    expect(one.status).toBe(202)
    expect(all.status).toBe(202)
    expect(ports.service.refreshRepository).toHaveBeenCalledWith(
      actor,
      repositoryId,
      'refresh-attempt-one',
    )
    expect(ports.service.refreshAllRepositories).toHaveBeenCalledWith(
      actor,
      'refresh-attempt-one',
    )
  })

  it('rejects cross-origin, invalid identity and missing retry keys', async () => {
    const ports = dependencies()
    const crossOrigin = await handleRepositoryRefresh(
      new Request('https://runbooks.example.test/api/v1/repositories/refresh', {
        method: 'POST',
        headers: {
          origin: 'https://attacker.example.test',
          'idempotency-key': 'attempt',
        },
      }),
      null,
      ports,
    )
    const invalidId = await handleRepositoryRefresh(
      request('/api/v1/repositories/not-an-id/refresh'),
      'not-an-id',
      ports,
    )
    const missingKey = await handleRepositoryRefresh(
      request(`/api/v1/repositories/${repositoryId}/refresh`, ''),
      repositoryId,
      ports,
    )
    expect(crossOrigin.status).toBe(403)
    expect(invalidId.status).toBe(404)
    expect(missingKey.status).toBe(422)
    expect(ports.service.refreshRepository).not.toHaveBeenCalled()
  })
})
