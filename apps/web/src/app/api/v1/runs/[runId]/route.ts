import { handleGetRun } from '../../compositions/composition-http'
import { authoritativeCompositionRouteDependencies } from '../../compositions/composition-route-dependencies'

export const dynamic = 'force-dynamic'

export function GET(
  request: Request,
  context: { params: Promise<{ runId: string }> },
) {
  return context.params.then(({ runId }) =>
    handleGetRun(request, runId, authoritativeCompositionRouteDependencies()),
  )
}
