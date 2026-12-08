import { resolveAuthenticatedWorkspaceContext } from '../../../../server/authenticated-workspace-context'
import { getGeneratedArtifactServer } from '../../../../server/generated-artifacts'

import type { GeneratedArtifactRouteDependencies } from './artifact-http'

export function generatedArtifactRouteDependencies(): GeneratedArtifactRouteDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    service: getGeneratedArtifactServer(),
  }
}
