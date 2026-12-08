import type {
  OperationsActor,
  OperationsActorLookup,
} from '@devrunbook/application'
import { DrizzleOperationsActorLookup } from '@devrunbook/db'

import { getAuth } from '../auth/auth'
import { AuthenticatedWorkspaceContextError } from './authenticated-workspace-context'

export async function resolveAuthenticatedOperationsContext(
  request: Request,
  lookup: OperationsActorLookup = new DrizzleOperationsActorLookup(),
): Promise<OperationsActor> {
  const session = await getAuth().api.getSession({ headers: request.headers })
  if (!session?.user.id) {
    throw new AuthenticatedWorkspaceContextError('authentication_required')
  }
  const actor = await lookup.findOperationsActor(session.user.id)
  if (!actor) {
    throw new AuthenticatedWorkspaceContextError('workspace_access_denied')
  }
  return actor
}
