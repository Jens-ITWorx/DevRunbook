import { resolveAuthenticatedWorkspaceContext } from '../../../../server/authenticated-workspace-context'
import { getPrivatePlaybookServer } from '../../../../server/private-playbooks'

import type { PlaybookImportRouteDependencies } from './playbook-import-http'

export function playbookImportRouteDependencies(): PlaybookImportRouteDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    service: getPrivatePlaybookServer(),
  }
}
