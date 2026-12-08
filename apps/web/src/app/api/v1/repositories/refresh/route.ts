import { resolveAuthenticatedWorkspaceContext } from '../../../../../server/authenticated-workspace-context'
import { getGiteaIntegrationServer } from '../../../../../server/gitea-integrations'
import { handleRepositoryRefresh } from '../repository-refresh-http'

export const dynamic = 'force-dynamic'

export function POST(request: Request) {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return handleRepositoryRefresh(request, null, {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    service: getGiteaIntegrationServer(),
  })
}
