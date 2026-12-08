import type {
  ActiveWorkspaceLookup,
  InstanceRole,
  WorkspaceAuthorizationLookup,
  WorkspaceAuthorizationRecord,
  WorkspaceRole,
  WorkspaceSelectionLookup,
  WorkspaceSelectionOption,
} from '@devrunbook/application'
import { and, asc, eq, isNull } from 'drizzle-orm'

import { getDatabase } from '../index'
import { users, workspaceMemberships, workspaces } from '../schema'

type Database = ReturnType<typeof getDatabase>

const validInstanceRoles = new Set<InstanceRole>([
  'instance_owner',
  'instance_admin',
  'user',
])
const validWorkspaceRoles = new Set<WorkspaceRole>([
  'viewer',
  'editor',
  'owner',
])

export function buildWorkspaceAuthorizationQuery(
  database: Database,
  userId: string,
  workspaceId: string,
) {
  return database
    .select({
      userId: users.id,
      instanceRole: users.instanceRole,
      userStatus: users.status,
      workspaceId: workspaces.id,
      workspaceRole: workspaceMemberships.role,
    })
    .from(users)
    .innerJoin(
      workspaceMemberships,
      and(
        eq(workspaceMemberships.userId, users.id),
        eq(workspaceMemberships.workspaceId, workspaceId),
      ),
    )
    .innerJoin(
      workspaces,
      and(
        eq(workspaces.id, workspaceMemberships.workspaceId),
        isNull(workspaces.deletedAt),
      ),
    )
    .where(
      and(
        eq(users.id, userId),
        eq(users.status, 'active'),
        isNull(users.deletedAt),
        eq(workspaces.id, workspaceId),
      ),
    )
    .limit(1)
}

export function buildDeterministicActiveWorkspaceQuery(
  database: Database,
  userId: string,
) {
  return database
    .select({ workspaceId: workspaceMemberships.workspaceId })
    .from(users)
    .innerJoin(workspaceMemberships, eq(workspaceMemberships.userId, users.id))
    .innerJoin(
      workspaces,
      and(
        eq(workspaces.id, workspaceMemberships.workspaceId),
        isNull(workspaces.deletedAt),
      ),
    )
    .where(
      and(
        eq(users.id, userId),
        eq(users.status, 'active'),
        isNull(users.deletedAt),
      ),
    )
    .orderBy(asc(workspaces.createdAt), asc(workspaces.id))
    .limit(1)
}

export function buildAuthorizedWorkspaceSelectionQuery(
  database: Database,
  userId: string,
) {
  return database
    .select({
      id: workspaces.id,
      name: workspaces.name,
      type: workspaces.type,
      role: workspaceMemberships.role,
    })
    .from(users)
    .innerJoin(workspaceMemberships, eq(workspaceMemberships.userId, users.id))
    .innerJoin(
      workspaces,
      and(
        eq(workspaces.id, workspaceMemberships.workspaceId),
        isNull(workspaces.deletedAt),
      ),
    )
    .where(
      and(
        eq(users.id, userId),
        eq(users.status, 'active'),
        isNull(users.deletedAt),
      ),
    )
    .orderBy(asc(workspaces.name), asc(workspaces.id))
}

export class DrizzleActiveWorkspaceLookup implements ActiveWorkspaceLookup {
  constructor(private readonly database: Database = getDatabase()) {}

  async findDeterministicActiveWorkspaceId(
    userId: string,
  ): Promise<string | null> {
    const [row] = await buildDeterministicActiveWorkspaceQuery(
      this.database,
      userId,
    )
    return row?.workspaceId ?? null
  }
}

export class DrizzleWorkspaceSelectionLookup implements WorkspaceSelectionLookup {
  constructor(private readonly database: Database = getDatabase()) {}

  async listAuthorizedWorkspaces(
    userId: string,
  ): Promise<readonly WorkspaceSelectionOption[]> {
    const rows = await buildAuthorizedWorkspaceSelectionQuery(
      this.database,
      userId,
    )
    return rows.flatMap((row) => {
      if (
        (row.type !== 'personal' && row.type !== 'team') ||
        !validWorkspaceRoles.has(row.role as WorkspaceRole)
      ) {
        return []
      }
      return [
        {
          id: row.id,
          name: row.name,
          type: row.type,
          role: row.role as WorkspaceRole,
        },
      ]
    })
  }
}

export class DrizzleWorkspaceAuthorizationLookup implements WorkspaceAuthorizationLookup {
  constructor(private readonly database: Database = getDatabase()) {}

  async findWorkspaceAuthorization(
    userId: string,
    workspaceId: string,
  ): Promise<WorkspaceAuthorizationRecord | null> {
    const [row] = await buildWorkspaceAuthorizationQuery(
      this.database,
      userId,
      workspaceId,
    )
    if (
      !row ||
      row.userStatus !== 'active' ||
      !validInstanceRoles.has(row.instanceRole as InstanceRole) ||
      !validWorkspaceRoles.has(row.workspaceRole as WorkspaceRole)
    ) {
      return null
    }
    return {
      userId: row.userId,
      instanceRole: row.instanceRole as InstanceRole,
      userStatus: 'active',
      workspaceId: row.workspaceId,
      workspaceRole: row.workspaceRole as WorkspaceRole,
    }
  }
}
