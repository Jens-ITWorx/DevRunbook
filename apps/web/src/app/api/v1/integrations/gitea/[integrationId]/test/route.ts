import { handleTestGiteaIntegration } from '../../integration-http'
import { giteaIntegrationRouteDependencies } from '../../integration-route-dependencies'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ integrationId: string }> }

export async function POST(request: Request, context: RouteContext) {
  const { integrationId } = await context.params
  return handleTestGiteaIntegration(
    request,
    integrationId,
    giteaIntegrationRouteDependencies(),
  )
}
