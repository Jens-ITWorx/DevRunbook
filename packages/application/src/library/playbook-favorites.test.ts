import { describe, expect, it, vi } from 'vitest'

import {
  mutatePlaybookFavorite,
  type PlaybookFavoriteStore,
} from './playbook-favorites'

const actor = {
  userId: '00000000-0000-4000-8000-000000000001',
  workspaceId: '00000000-0000-4000-8000-000000000002',
}
const playbookId = '00000000-0000-4000-8000-000000000003'

describe('mutatePlaybookFavorite', () => {
  it.each(['add', 'remove'] as const)(
    'passes only authorized actor identity to the %s mutation',
    async (mutation) => {
      const mutateFavorite = vi.fn(async () => true)
      const store: PlaybookFavoriteStore = { mutateFavorite }

      await expect(
        mutatePlaybookFavorite(store, { actor, playbookId, mutation }),
      ).resolves.toBeUndefined()
      expect(mutateFavorite).toHaveBeenCalledWith({
        ...actor,
        playbookId,
        mutation,
      })
    },
  )

  it('uses the same not-found failure for missing and inaccessible targets', async () => {
    const store: PlaybookFavoriteStore = {
      mutateFavorite: async () => false,
    }

    await expect(
      mutatePlaybookFavorite(store, { actor, playbookId, mutation: 'add' }),
    ).rejects.toMatchObject({ code: 'playbook_not_found' })
  })
})
