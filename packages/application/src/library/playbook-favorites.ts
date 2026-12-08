import { DomainError } from '@devrunbook/domain'

import type { ActorContext } from '../auth/workspace-authorization'

export type PlaybookFavoriteMutation = 'add' | 'remove'

export interface PlaybookFavoriteMutationInput {
  readonly actor: Pick<ActorContext, 'userId' | 'workspaceId'>
  readonly playbookId: string
  readonly mutation: PlaybookFavoriteMutation
}

/**
 * The persistence adapter must check target accessibility and apply the
 * mutation in one transaction. A false result deliberately conflates missing
 * and inaccessible playbooks.
 */
export interface PlaybookFavoriteStore {
  mutateFavorite(input: {
    readonly workspaceId: string
    readonly userId: string
    readonly playbookId: string
    readonly mutation: PlaybookFavoriteMutation
  }): Promise<boolean>
}

export async function mutatePlaybookFavorite(
  store: PlaybookFavoriteStore,
  input: PlaybookFavoriteMutationInput,
): Promise<void> {
  const accessible = await store.mutateFavorite({
    workspaceId: input.actor.workspaceId,
    userId: input.actor.userId,
    playbookId: input.playbookId,
    mutation: input.mutation,
  })
  if (!accessible) {
    throw new DomainError(
      'playbook_not_found',
      'Playbook was not found in the authorized workspace',
    )
  }
}
