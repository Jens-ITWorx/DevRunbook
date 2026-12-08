import {
  createPersonalPlaybookCollection,
  listPersonalPlaybookCollections,
  persistPlaybookCollectionItem,
} from '../../../../server/playbook-collections'
import { resolveAuthenticatedWorkspaceContext } from '../../../../server/authenticated-workspace-context'
import {
  handleCreateCollection,
  handleListCollections,
  type CollectionRouteDependencies,
} from './collection-http'

export const dynamic = 'force-dynamic'

export function collectionRouteDependencies(): CollectionRouteDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    list: listPersonalPlaybookCollections,
    create: createPersonalPlaybookCollection,
    mutateItem: persistPlaybookCollectionItem,
  }
}

export function GET(request: Request) {
  return handleListCollections(request, collectionRouteDependencies())
}

export function POST(request: Request) {
  return handleCreateCollection(request, collectionRouteDependencies())
}
