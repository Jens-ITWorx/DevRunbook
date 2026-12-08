import {
  handleGetPrivatePlaybook,
  handleUpdatePrivatePlaybook,
} from '../private-playbook-http'
import { privatePlaybookRouteDependencies } from '../private-playbook-route-dependencies'

export const dynamic = 'force-dynamic'

interface RouteContext {
  readonly params: Promise<{ readonly versionId: string }>
}

export async function GET(request: Request, context: RouteContext) {
  const { versionId } = await context.params
  return handleGetPrivatePlaybook(
    request,
    versionId,
    privatePlaybookRouteDependencies(),
  )
}

export async function PUT(request: Request, context: RouteContext) {
  const { versionId } = await context.params
  return handleUpdatePrivatePlaybook(
    request,
    versionId,
    privatePlaybookRouteDependencies(),
  )
}
