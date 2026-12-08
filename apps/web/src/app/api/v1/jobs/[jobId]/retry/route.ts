import { handleRetryJob } from '../../../operations-http'
import { operationsRouteDependencies } from '../../../operations-route-dependencies'

export const dynamic = 'force-dynamic'

export async function POST(
  request: Request,
  context: { params: Promise<{ jobId: string }> },
) {
  return handleRetryJob(
    request,
    (await context.params).jobId,
    operationsRouteDependencies(),
  )
}
