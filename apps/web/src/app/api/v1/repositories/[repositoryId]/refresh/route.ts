import { resolveAuthenticatedWorkspaceContext } from '../../../../../../server/authenticated-workspace-context'
import { getGiteaIntegrationServer } from '../../../../../../server/gitea-integrations'
import { handleRepositoryRefresh } from '../../repository-refresh-http'

export const dynamic = 'force-dynamic'

export async function POST(
  request: Request,
  context: { readonly params: Promise<{ repositoryId: string }> },
) {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  const { repositoryId } = await context.params
  return handleRepositoryRefresh(request, repositoryId, {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    service: getGiteaIntegrationServer(),
  })
}
