import {
  handleCreateGiteaIntegration,
  handleListGiteaIntegrations,
} from './integration-http'
import { giteaIntegrationRouteDependencies } from './integration-route-dependencies'

export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  return handleListGiteaIntegrations(
    request,
    giteaIntegrationRouteDependencies(),
  )
}

export function POST(request: Request) {
  return handleCreateGiteaIntegration(
    request,
    giteaIntegrationRouteDependencies(),
  )
}
