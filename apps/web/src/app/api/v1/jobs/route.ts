import { handleListJobs } from '../operations-http'
import { operationsRouteDependencies } from '../operations-route-dependencies'

export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  return handleListJobs(request, operationsRouteDependencies())
}
