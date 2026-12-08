import { resolveAuthenticatedWorkspaceContext } from '../../../../server/authenticated-workspace-context'
import { getPrivatePlaybookServer } from '../../../../server/private-playbooks'

import type { PrivatePlaybookRouteDependencies } from './private-playbook-http'

export function privatePlaybookRouteDependencies(): PrivatePlaybookRouteDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    service: getPrivatePlaybookServer(),
  }
}
