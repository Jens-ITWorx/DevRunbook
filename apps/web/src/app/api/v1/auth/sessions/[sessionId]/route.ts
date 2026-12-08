import { createSessionRouteDependencies } from '../../../../../../server/session-management'
import { handleRevokeSession } from '../session-route'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ sessionId: string }> }

export async function DELETE(request: Request, context: RouteContext) {
  const { sessionId } = await context.params
  return handleRevokeSession(
    request,
    sessionId,
    createSessionRouteDependencies(),
  )
}
