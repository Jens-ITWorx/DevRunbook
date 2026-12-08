import type { ActorContext, PlaybookCollection } from '@devrunbook/application'
import { describe, expect, it, vi } from 'vitest'

import { AuthenticatedWorkspaceContextError } from '../../../../server/authenticated-workspace-context'
import {
  handleCollectionItemMutation,
  handleCreateCollection,
  handleListCollections,
  type CollectionRouteDependencies,
} from './collection-http'

const origin = 'https://runbook.example.test'
const collectionId = '00000000-0000-4000-8000-000000000003'
const playbookId = '00000000-0000-4000-8000-000000000004'
const actor: ActorContext = {
  userId: '00000000-0000-4000-8000-000000000001',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  instanceRole: 'user',
  workspaceRole: 'viewer',
}
const created: PlaybookCollection = {
  id: collectionId,
  name: 'Release checks',
  description: 'Before shipping',
  itemCount: 0,
  playbookIds: [],
  createdAt: new Date('2026-07-27T12:00:00.000Z'),
  updatedAt: new Date('2026-07-27T12:00:00.000Z'),
}

function dependencies(
  overrides: Partial<CollectionRouteDependencies> = {},
): CollectionRouteDependencies {
  return {
    publicBaseUrl: origin,
    resolveContext: vi.fn(async () => actor),
    list: vi.fn(async () => [created]),
    create: vi.fn(async () => created),
    mutateItem: vi.fn(async () => undefined),
    ...overrides,
  }
}

function mutationRequest(method: 'POST' | 'PUT' | 'DELETE', body?: unknown) {
  return new Request(`${origin}/api/v1/collections`, {
    method,
    headers: {
      origin,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status)
  expect(await response.json()).toMatchObject({
    error: { code, message: expect.any(String), requestId: expect.any(String) },
  })
}

describe('collection HTTP contract', () => {
  it('lists only the authenticated actor personal collections', async () => {
    const context = dependencies()
    const response = await handleListCollections(
      new Request(`${origin}/api/v1/collections`),
      context,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual([
      {
        ...created,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      },
    ])
    expect(context.list).toHaveBeenCalledWith(actor)
  })

  it('creates from the closed JSON body and rejects unknown fields', async () => {
    const context = dependencies()
    const response = await handleCreateCollection(
      mutationRequest('POST', {
        name: 'Release checks',
        description: 'Before shipping',
      }),
      context,
    )
    expect(response.status).toBe(201)
    expect(context.create).toHaveBeenCalledWith(actor, {
      name: 'Release checks',
      description: 'Before shipping',
    })

    await expectError(
      await handleCreateCollection(
        mutationRequest('POST', { name: 'Unsafe', workspaceId: 'substitute' }),
        dependencies(),
      ),
      422,
      'collection_request_invalid',
    )
  })

  it.each([
    ['PUT', 'add'],
    ['DELETE', 'remove'],
  ] as const)(
    'maps %s to an idempotent %s item mutation',
    async (method, mutation) => {
      const context = dependencies()
      const response = await handleCollectionItemMutation(
        mutationRequest(method),
        collectionId,
        playbookId,
        mutation,
        context,
      )
      expect(response.status).toBe(204)
      expect(context.mutateItem).toHaveBeenCalledWith({
        actor,
        collectionId,
        playbookId,
        mutation,
      })
    },
  )

  it('conflates malformed and cross-workspace substituted targets', async () => {
    await expectError(
      await handleCollectionItemMutation(
        mutationRequest('PUT'),
        'not-a-uuid',
        playbookId,
        'add',
        dependencies(),
      ),
      404,
      'collection_target_not_found',
    )
    await expectError(
      await handleCollectionItemMutation(
        mutationRequest('PUT'),
        collectionId,
        playbookId,
        'add',
        dependencies({
          mutateItem: vi.fn(async () => {
            throw { code: 'collection_target_not_found', secret: 'workspace-b' }
          }),
        }),
      ),
      404,
      'collection_target_not_found',
    )
  })

  it('enforces same-origin mutations and safe authentication errors', async () => {
    const foreign = mutationRequest('PUT')
    foreign.headers.set('origin', 'https://attacker.example.test')
    await expectError(
      await handleCollectionItemMutation(
        foreign,
        collectionId,
        playbookId,
        'add',
        dependencies(),
      ),
      403,
      'invalid_origin',
    )
    await expectError(
      await handleListCollections(
        new Request(`${origin}/api/v1/collections`),
        dependencies({
          resolveContext: vi.fn(async () => {
            throw new AuthenticatedWorkspaceContextError(
              'authentication_required',
            )
          }),
        }),
      ),
      401,
      'authentication_required',
    )
  })
})
