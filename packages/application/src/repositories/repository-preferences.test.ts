import { describe, expect, it, vi } from 'vitest'

import {
  listRepositoryPreferences,
  setRepositoryPreference,
  type RepositoryPreferenceStore,
} from './repository-preferences'

const actor = {
  userId: 'user-1',
  workspaceId: 'workspace-1',
  workspaceRole: 'viewer',
  instanceRole: 'user',
} as const

describe('repository preferences', () => {
  it('always scopes personal ordering to the authenticated workspace and user', async () => {
    const list = vi.fn(async () => [])
    const store: RepositoryPreferenceStore = {
      list,
      set: vi.fn(async () => true),
    }
    await expect(listRepositoryPreferences(store, actor)).resolves.toEqual([])
    expect(list).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      userId: 'user-1',
    })
  })

  it('persists favorite and last-used state without granting repository access', async () => {
    const set = vi.fn(async () => true)
    const store: RepositoryPreferenceStore = {
      list: vi.fn(async () => []),
      set,
    }
    await setRepositoryPreference(store, actor, {
      repositoryId: 'repository-1',
      favorite: true,
      markUsed: true,
    })
    expect(set).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      userId: 'user-1',
      repositoryId: 'repository-1',
      favorite: true,
      markUsed: true,
    })
  })

  it('maps a cross-workspace or missing repository to the same not-found error', async () => {
    const store: RepositoryPreferenceStore = {
      list: vi.fn(async () => []),
      set: vi.fn(async () => false),
    }
    await expect(
      setRepositoryPreference(store, actor, {
        repositoryId: 'repository-outside-scope',
        favorite: true,
      }),
    ).rejects.toMatchObject({ code: 'repository_preference_not_found' })
  })
})
