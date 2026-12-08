import { DomainError } from '@devrunbook/domain'

import type { ActorContext } from '../auth/workspace-authorization'

export interface RepositoryPreference {
  readonly repositoryId: string
  readonly favorite: boolean
  readonly lastUsedAt: Date | null
}

export interface RepositoryPreferenceStore {
  list(input: {
    readonly workspaceId: string
    readonly userId: string
  }): Promise<readonly RepositoryPreference[]>
  set(input: {
    readonly workspaceId: string
    readonly userId: string
    readonly repositoryId: string
    readonly favorite?: boolean
    readonly markUsed?: boolean
  }): Promise<boolean>
}

export function listRepositoryPreferences(
  store: RepositoryPreferenceStore,
  actor: ActorContext,
) {
  return store.list({ workspaceId: actor.workspaceId, userId: actor.userId })
}

export async function setRepositoryPreference(
  store: RepositoryPreferenceStore,
  actor: ActorContext,
  input: {
    readonly repositoryId: string
    readonly favorite?: boolean
    readonly markUsed?: boolean
  },
): Promise<void> {
  if (input.favorite === undefined && input.markUsed !== true) {
    throw new DomainError(
      'repository_preference_invalid',
      'No repository preference change was supplied',
    )
  }
  const found = await store.set({
    workspaceId: actor.workspaceId,
    userId: actor.userId,
    repositoryId: input.repositoryId,
    ...(input.favorite === undefined ? {} : { favorite: input.favorite }),
    ...(input.markUsed === undefined ? {} : { markUsed: input.markUsed }),
  })
  if (!found) {
    throw new DomainError(
      'repository_preference_not_found',
      'Repository was not found',
    )
  }
}
