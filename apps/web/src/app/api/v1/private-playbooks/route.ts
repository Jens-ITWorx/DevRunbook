import { handleListPrivatePlaybooks } from './private-playbook-http'
import { privatePlaybookRouteDependencies } from './private-playbook-route-dependencies'

export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  return handleListPrivatePlaybooks(request, privatePlaybookRouteDependencies())
}
