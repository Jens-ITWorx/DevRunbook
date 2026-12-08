import type { ActorContext } from '@devrunbook/application'
import { describe, expect, it, vi } from 'vitest'

import { AuthenticatedWorkspaceContextError } from '../../../../../server/authenticated-workspace-context'
import {
  handleFavoriteMutation,
  type FavoriteRouteDependencies,
} from './favorite-route'

const origin = 'https://runbook.example.test'
const playbookId = '00000000-0000-4000-8000-000000000003'
const actor: ActorContext = {
  userId: '00000000-0000-4000-8000-000000000001',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  instanceRole: 'user',
  workspaceRole: 'viewer',
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  expect(response.headers.get('content-type')).toContain('application/json')
  expect(await response.json()).toEqual({
    error: {
      code,
      message: expect.any(String),
      requestId: expect.stringMatching(uuid),
    },
  })
}

function request(
  method: 'PUT' | 'DELETE',
  requestOrigin: string | null = origin,
) {
  const headers = new Headers()
  if (requestOrigin) headers.set('origin', requestOrigin)
  return new Request(`${origin}/api/v1/favorites/${playbookId}`, {
    method,
    headers,
  })
}

function dependencies(
  overrides: Partial<FavoriteRouteDependencies> = {},
): FavoriteRouteDependencies {
  return {
    publicBaseUrl: origin,
    resolveContext: vi.fn(async () => actor),
    mutate: vi.fn(async () => undefined),
    ...overrides,
  }
}

describe('favorite mutation route', () => {
  it.each([
    ['PUT', 'add'],
    ['DELETE', 'remove'],
  ] as const)(
    'maps %s to an idempotent %s mutation',
    async (method, mutation) => {
      const context = dependencies()
      const response = await handleFavoriteMutation(
        request(method),
        playbookId,
        mutation,
        context,
      )

      expect(response.status).toBe(204)
      expect(await response.text()).toBe('')
      expect(context.mutate).toHaveBeenCalledWith({
        actor,
        playbookId,
        mutation,
      })
    },
  )

  it.each([[null], ['https://attacker.example.test']])(
    'rejects a missing or foreign mutation origin: %s',
    async (requestOrigin) => {
      const context = dependencies()
      const response = await handleFavoriteMutation(
        request('PUT', requestOrigin),
        playbookId,
        'add',
        context,
      )

      await expectError(response, 403, 'invalid_origin')
      expect(context.resolveContext).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['authentication_required', 401],
    ['workspace_access_denied', 403],
  ] as const)('maps %s to a safe %s response', async (code, status) => {
    const context = dependencies({
      resolveContext: vi.fn(async () => {
        throw new AuthenticatedWorkspaceContextError(code)
      }),
    })
    const response = await handleFavoriteMutation(
      request('PUT'),
      playbookId,
      'add',
      context,
    )

    const body = await response.clone().text()
    await expectError(response, status, code)
    expect(body).not.toContain(actor.workspaceId)
  })

  it('conflates invalid, inaccessible, and missing playbook IDs as not found', async () => {
    const inaccessible = dependencies({
      mutate: vi.fn(async () => {
        throw { code: 'playbook_not_found', detail: 'private workspace id' }
      }),
    })
    const invalidResponse = await handleFavoriteMutation(
      request('PUT'),
      'not-a-uuid',
      'add',
      dependencies(),
    )
    const inaccessibleResponse = await handleFavoriteMutation(
      request('PUT'),
      playbookId,
      'add',
      inaccessible,
    )

    await expectError(invalidResponse, 404, 'playbook_not_found')
    await expectError(inaccessibleResponse, 404, 'playbook_not_found')
  })

  it('redacts unexpected persistence failures', async () => {
    const context = dependencies({
      mutate: vi.fn(async () => {
        throw new Error('postgresql://operator:secret@database/internal')
      }),
    })
    const response = await handleFavoriteMutation(
      request('DELETE'),
      playbookId,
      'remove',
      context,
    )
    const responseBody = await response.json()
    const body = JSON.stringify(responseBody)

    expect(response.status).toBe(503)
    expect(responseBody).toEqual({
      error: {
        code: 'favorite_service_unavailable',
        message: 'Favorite service unavailable',
        requestId: expect.stringMatching(uuid),
      },
    })
    expect(body).not.toContain('secret')
    expect(body).not.toContain('postgresql')
  })
})
