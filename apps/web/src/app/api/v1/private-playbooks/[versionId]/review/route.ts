import { handleReviewPrivatePlaybook } from '../../private-playbook-quality-http'
import { privatePlaybookQualityRouteDependencies } from '../../private-playbook-quality-route-dependencies'

export const dynamic = 'force-dynamic'

interface RouteContext {
  readonly params: Promise<{ readonly versionId: string }>
}

export async function POST(request: Request, context: RouteContext) {
  const { versionId } = await context.params
  return handleReviewPrivatePlaybook(
    request,
    versionId,
    privatePlaybookQualityRouteDependencies(),
  )
}
