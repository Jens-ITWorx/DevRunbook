import { describe, expect, it, vi } from 'vitest'

import {
  createPlaybookCollection,
  listPlaybookCollections,
  mutatePlaybookCollectionItem,
  type PlaybookCollectionStore,
} from './playbook-collections'

const actor = {
  userId: '00000000-0000-4000-8000-000000000001',
  workspaceId: '00000000-0000-4000-8000-000000000002',
}

function store(
  overrides: Partial<PlaybookCollectionStore> = {},
): PlaybookCollectionStore {
  return {
    list: vi.fn(async () => []),
    create: vi.fn(async (input) => ({
      id: '00000000-0000-4000-8000-000000000003',
      name: input.name,
      description: input.description,
      itemCount: 0,
      playbookIds: [],
      createdAt: new Date('2026-07-27T12:00:00.000Z'),
      updatedAt: new Date('2026-07-27T12:00:00.000Z'),
    })),
    mutateItem: vi.fn(async () => true),
    ...overrides,
  }
}

describe('playbook collections', () => {
  it('lists only through the actor workspace and creator scope', async () => {
    const persistence = store()
    await listPlaybookCollections(persistence, actor)
    expect(persistence.list).toHaveBeenCalledWith({
      workspaceId: actor.workspaceId,
      createdBy: actor.userId,
    })
  })

  it('normalizes bounded collection content before creation', async () => {
    const persistence = store()
    await createPlaybookCollection(persistence, {
      actor,
      name: '  Release readiness  ',
      description: '  Checks before shipping.  ',
    })
    expect(persistence.create).toHaveBeenCalledWith({
      workspaceId: actor.workspaceId,
      createdBy: actor.userId,
      name: 'Release readiness',
      description: 'Checks before shipping.',
    })
  })

  it.each([
    ['', 'collection_name_invalid'],
    ['x'.repeat(81), 'collection_name_invalid'],
    ['unsafe\u0000name', 'collection_name_invalid'],
  ])('rejects invalid name %#', async (name, code) => {
    await expect(
      createPlaybookCollection(store(), { actor, name }),
    ).rejects.toMatchObject({ code })
  })

  it('rejects invalid descriptions and duplicate personal names', async () => {
    await expect(
      createPlaybookCollection(store(), {
        actor,
        name: 'Safe',
        description: 'x'.repeat(501),
      }),
    ).rejects.toMatchObject({ code: 'collection_description_invalid' })
    await expect(
      createPlaybookCollection(store({ create: async () => 'duplicate' }), {
        actor,
        name: 'Safe',
      }),
    ).rejects.toMatchObject({ code: 'collection_name_conflict' })
  })

  it('conflates substituted collections and inaccessible playbooks', async () => {
    const persistence = store({ mutateItem: async () => false })
    await expect(
      mutatePlaybookCollectionItem(persistence, {
        actor,
        collectionId: '00000000-0000-4000-8000-000000000004',
        playbookId: '00000000-0000-4000-8000-000000000005',
        mutation: 'add',
      }),
    ).rejects.toMatchObject({ code: 'collection_target_not_found' })
  })
})
