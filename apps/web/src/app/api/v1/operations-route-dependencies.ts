import { resolveAuthenticatedOperationsContext } from '../../../server/authenticated-operations-context'
import { getOperationsServer } from '../../../server/operations'

import type { OperationsHttpDependencies } from './operations-http'

export function operationsRouteDependencies(): OperationsHttpDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return {
    publicBaseUrl,
    resolveContext: resolveAuthenticatedOperationsContext,
    service: getOperationsServer(),
  }
}
