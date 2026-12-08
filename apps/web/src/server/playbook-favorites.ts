import {
  mutatePlaybookFavorite,
  type ActorContext,
  type PlaybookFavoriteMutation,
} from '@devrunbook/application'
import { DrizzlePlaybookFavoriteStore } from '@devrunbook/db'

export function persistPlaybookFavorite(input: {
  readonly actor: Pick<ActorContext, 'userId' | 'workspaceId'>
  readonly playbookId: string
  readonly mutation: PlaybookFavoriteMutation
}): Promise<void> {
  return mutatePlaybookFavorite(new DrizzlePlaybookFavoriteStore(), input)
}
