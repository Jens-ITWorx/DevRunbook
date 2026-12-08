import { createSessionRouteDependencies } from '../../../../../server/session-management'
import { handleListSessions } from './session-route'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  return handleListSessions(request, createSessionRouteDependencies())
}
