import { handleGetJob } from '../../operations-http'
import { operationsRouteDependencies } from '../../operations-route-dependencies'

export const dynamic = 'force-dynamic'

export async function GET(
  request: Request,
  context: { params: Promise<{ jobId: string }> },
) {
  return handleGetJob(
    request,
    (await context.params).jobId,
    operationsRouteDependencies(),
  )
}
