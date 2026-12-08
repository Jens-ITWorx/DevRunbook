import { resolveAuthenticatedWorkspaceContext } from '../../../../../server/authenticated-workspace-context'
import { persistPlaybookFavorite } from '../../../../../server/playbook-favorites'
import {
  handleFavoriteMutation,
  type FavoriteRouteDependencies,
} from './favorite-route'

export const dynamic = 'force-dynamic'

function dependencies(): FavoriteRouteDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    mutate: persistPlaybookFavorite,
  }
}

type RouteContext = { params: Promise<{ playbookId: string }> }

export async function PUT(request: Request, context: RouteContext) {
  const { playbookId } = await context.params
  return handleFavoriteMutation(request, playbookId, 'add', dependencies())
}

export async function DELETE(request: Request, context: RouteContext) {
  const { playbookId } = await context.params
  return handleFavoriteMutation(request, playbookId, 'remove', dependencies())
}
