import { DomainError } from '@devrunbook/domain'

export const instanceRoles = [
  'instance_owner',
  'instance_admin',
  'user',
] as const
export type InstanceRole = (typeof instanceRoles)[number]

export const workspaceRoles = ['viewer', 'editor', 'owner'] as const
export type WorkspaceRole = (typeof workspaceRoles)[number]

export const workspaceActions = ['read', 'write', 'destructive'] as const
export type WorkspaceAction = (typeof workspaceActions)[number]

export interface AuthenticatedActor {
  readonly userId: string
}

export interface ActorContext {
  readonly userId: string
  readonly instanceRole: InstanceRole
  readonly workspaceId: string
  readonly workspaceRole: WorkspaceRole
}

export interface WorkspaceAuthorizationRecord extends ActorContext {
  readonly userStatus: 'active' | 'disabled' | 'pending_deletion'
}

/**
 * Implementations must resolve the actor and target workspace in one bounded
 * lookup. Missing users, deleted users/workspaces, and missing memberships all
 * return null so callers cannot distinguish cross-workspace object existence.
 */
export interface WorkspaceAuthorizationLookup {
  findWorkspaceAuthorization(
    userId: string,
    workspaceId: string,
  ): Promise<WorkspaceAuthorizationRecord | null>
}

export interface ActiveWorkspaceLookup {
  /** Returns one stable active membership without exposing other workspaces. */
  findDeterministicActiveWorkspaceId(userId: string): Promise<string | null>
}

export interface WorkspaceSelectionOption {
  readonly id: string
  readonly name: string
  readonly type: 'personal' | 'team'
  readonly role: WorkspaceRole
}

export interface WorkspaceSelectionLookup {
  /** Lists only active, authorized memberships for the signed-in actor. */
  listAuthorizedWorkspaces(
    userId: string,
  ): Promise<readonly WorkspaceSelectionOption[]>
}

export interface AuthorizeWorkspaceRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
  readonly action: WorkspaceAction
}

const minimumRole: Record<WorkspaceAction, WorkspaceRole> = {
  read: 'viewer',
  write: 'editor',
  destructive: 'owner',
}

const roleRank: Record<WorkspaceRole, number> = {
  viewer: 0,
  editor: 1,
  owner: 2,
}

function denyWorkspaceAccess(): never {
  throw new DomainError(
    'workspace_access_denied',
    'Workspace access is not permitted',
  )
}

export async function authorizeWorkspaceAction(
  lookup: WorkspaceAuthorizationLookup,
  request: AuthorizeWorkspaceRequest,
): Promise<ActorContext> {
  if (!request.actor?.userId) {
    throw new DomainError(
      'authentication_required',
      'Authentication is required',
    )
  }

  const authorization = await lookup.findWorkspaceAuthorization(
    request.actor.userId,
    request.workspaceId,
  )
  if (
    !authorization ||
    !instanceRoles.includes(authorization.instanceRole) ||
    !workspaceRoles.includes(authorization.workspaceRole) ||
    !workspaceActions.includes(request.action) ||
    authorization.userId !== request.actor.userId ||
    authorization.workspaceId !== request.workspaceId ||
    authorization.userStatus !== 'active' ||
    roleRank[authorization.workspaceRole] <
      roleRank[minimumRole[request.action]]
  ) {
    denyWorkspaceAccess()
  }

  return Object.freeze({
    userId: authorization.userId,
    instanceRole: authorization.instanceRole,
    workspaceId: authorization.workspaceId,
    workspaceRole: authorization.workspaceRole,
  })
}
