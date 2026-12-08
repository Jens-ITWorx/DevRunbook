import { resolveAuthenticatedWorkspaceContext } from '../../../../../server/authenticated-workspace-context'
import { getGiteaIntegrationServer } from '../../../../../server/gitea-integrations'

import type { GiteaIntegrationRouteDependencies } from './integration-http'

export function giteaIntegrationRouteDependencies(): GiteaIntegrationRouteDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    service: getGiteaIntegrationServer(),
  }
}
