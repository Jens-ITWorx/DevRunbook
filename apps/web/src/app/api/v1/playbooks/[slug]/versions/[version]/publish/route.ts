import { handlePublishPrivatePlaybook } from '../../../../../private-playbooks/private-playbook-quality-http'
import { privatePlaybookQualityRouteDependencies } from '../../../../../private-playbooks/private-playbook-quality-route-dependencies'

export const dynamic = 'force-dynamic'

interface RouteContext {
  readonly params: Promise<{
    readonly slug: string
    readonly version: string
  }>
}

export async function POST(request: Request, context: RouteContext) {
  const { slug: playbookId, version } = await context.params
  return handlePublishPrivatePlaybook(
    request,
    playbookId,
    version,
    privatePlaybookQualityRouteDependencies(),
  )
}
