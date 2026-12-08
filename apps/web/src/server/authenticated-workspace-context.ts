import {
  authorizeWorkspaceAction,
  type ActiveWorkspaceLookup,
  type ActorContext,
  type WorkspaceAuthorizationLookup,
} from '@devrunbook/application'
import {
  DrizzleActiveWorkspaceLookup,
  DrizzleWorkspaceAuthorizationLookup,
} from '@devrunbook/db'

import { getAuth } from '../auth/auth'

export type AuthenticatedWorkspaceContextErrorCode =
  'authentication_required' | 'workspace_access_denied'

export class AuthenticatedWorkspaceContextError extends Error {
  constructor(readonly code: AuthenticatedWorkspaceContextErrorCode) {
    super(
      code === 'authentication_required'
        ? 'Authentication is required'
        : 'Workspace access is not permitted',
    )
    this.name = 'AuthenticatedWorkspaceContextError'
  }
}

export interface SessionUserLookup {
  findSessionUserId(headers: Headers): Promise<string | null>
}

export interface AuthenticatedWorkspaceContextDependencies {
  readonly sessions: SessionUserLookup
  readonly activeWorkspaces: ActiveWorkspaceLookup
  readonly authorization: WorkspaceAuthorizationLookup
}

const betterAuthSessions: SessionUserLookup = {
  async findSessionUserId(headers) {
    const session = await getAuth().api.getSession({ headers })
    return session?.user.id ?? null
  },
}

function productionDependencies(): AuthenticatedWorkspaceContextDependencies {
  return {
    sessions: betterAuthSessions,
    activeWorkspaces: new DrizzleActiveWorkspaceLookup(),
    authorization: new DrizzleWorkspaceAuthorizationLookup(),
  }
}

export async function resolveAuthenticatedWorkspaceContext(
  request: Request,
  dependencies: AuthenticatedWorkspaceContextDependencies = productionDependencies(),
): Promise<ActorContext> {
  const userId = await dependencies.sessions.findSessionUserId(request.headers)
  if (!userId) {
    throw new AuthenticatedWorkspaceContextError('authentication_required')
  }
  const selectedWorkspaceId = request.headers
    .get('cookie')
    ?.split(';')
    .map((part) => part.trim().split('='))
    .find(([name]) => name === 'devrunbook_workspace_id')?.[1]
  if (selectedWorkspaceId && /^[0-9a-f-]{36}$/iu.test(selectedWorkspaceId)) {
    try {
      return await authorizeWorkspaceAction(dependencies.authorization, {
        actor: { userId },
        workspaceId: selectedWorkspaceId,
        action: 'read',
      })
    } catch (error) {
      if (
        error === null ||
        typeof error !== 'object' ||
        !('code' in error) ||
        error.code !== 'workspace_access_denied'
      ) {
        throw error
      }
    }
  }
  const workspaceId =
    await dependencies.activeWorkspaces.findDeterministicActiveWorkspaceId(
      userId,
    )
  if (!workspaceId) {
    throw new AuthenticatedWorkspaceContextError('workspace_access_denied')
  }
  try {
    return await authorizeWorkspaceAction(dependencies.authorization, {
      actor: { userId },
      workspaceId,
      action: 'read',
    })
  } catch (error) {
    if (
      error !== null &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'workspace_access_denied'
    ) {
      throw new AuthenticatedWorkspaceContextError('workspace_access_denied')
    }
    throw error
  }
}
