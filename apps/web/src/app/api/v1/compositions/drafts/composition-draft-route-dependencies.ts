import { resolveAuthenticatedWorkspaceContext } from '../../../../../server/authenticated-workspace-context'
import { getCompositionDraftServer } from '../../../../../server/composition-drafts'

import type { CompositionDraftRouteDependencies } from './composition-draft-http'

export function compositionDraftRouteDependencies(): CompositionDraftRouteDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    service: getCompositionDraftServer(),
  }
}
