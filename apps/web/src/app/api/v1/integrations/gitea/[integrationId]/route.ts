import {
  handleDeleteGiteaIntegration,
  handleGetGiteaIntegration,
} from '../integration-http'
import { giteaIntegrationRouteDependencies } from '../integration-route-dependencies'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ integrationId: string }> }

export async function GET(request: Request, context: RouteContext) {
  const { integrationId } = await context.params
  return handleGetGiteaIntegration(
    request,
    integrationId,
    giteaIntegrationRouteDependencies(),
  )
}

export async function DELETE(request: Request, context: RouteContext) {
  const { integrationId } = await context.params
  return handleDeleteGiteaIntegration(
    request,
    integrationId,
    giteaIntegrationRouteDependencies(),
  )
}
