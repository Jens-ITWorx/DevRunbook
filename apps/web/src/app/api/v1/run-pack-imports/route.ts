import { resolveAuthenticatedWorkspaceContext } from '../../../../server/authenticated-workspace-context'
import { getRunPackImportServer } from '../../../../server/run-pack-imports'

import { handleVerifyRunPackImport } from './run-pack-import-http'

export const dynamic = 'force-dynamic'

export function POST(request: Request): Promise<Response> {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return handleVerifyRunPackImport(request, {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedWorkspaceContext,
    service: getRunPackImportServer(),
  })
}
