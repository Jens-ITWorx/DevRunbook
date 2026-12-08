import { handleCollectionItemMutation } from '../../../collection-http'
import { collectionRouteDependencies } from '../../../route'

export const dynamic = 'force-dynamic'

type RouteContext = {
  params: Promise<{ collectionId: string; playbookId: string }>
}

export async function PUT(request: Request, context: RouteContext) {
  const { collectionId, playbookId } = await context.params
  return handleCollectionItemMutation(
    request,
    collectionId,
    playbookId,
    'add',
    collectionRouteDependencies(),
  )
}

export async function DELETE(request: Request, context: RouteContext) {
  const { collectionId, playbookId } = await context.params
  return handleCollectionItemMutation(
    request,
    collectionId,
    playbookId,
    'remove',
    collectionRouteDependencies(),
  )
}
