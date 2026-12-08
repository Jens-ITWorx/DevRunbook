import { resolveAuthenticatedWorkspaceContext } from '../../../../server/authenticated-workspace-context'
import { getRepositoryProfileServer } from '../../../../server/repository-profiles'

import type { RepositoryRouteDependencies } from './repository-http'

export function repositoryRouteDependencies(): RepositoryRouteDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) {
    throw new Error('PUBLIC_BASE_URL is required')
  }
  return {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    service: getRepositoryProfileServer(),
  }
}
