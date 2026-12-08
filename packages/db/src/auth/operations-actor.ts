import type {
  InstanceRole,
  OperationsActor,
  OperationsActorLookup,
  WorkspaceRole,
} from '@devrunbook/application'
import { and, asc, eq, isNull } from 'drizzle-orm'

import { getDatabase } from '../index'
import { users, workspaceMemberships, workspaces } from '../schema'

type Database = ReturnType<typeof getDatabase>

export class DrizzleOperationsActorLookup implements OperationsActorLookup {
  constructor(private readonly database: Database = getDatabase()) {}

  async findOperationsActor(userId: string): Promise<OperationsActor | null> {
    const [row] = await this.database
      .select({
        userId: users.id,
        instanceRole: users.instanceRole,
        workspaceId: workspaces.id,
        workspaceRole: workspaceMemberships.role,
      })
      .from(users)
      .leftJoin(workspaceMemberships, eq(workspaceMemberships.userId, users.id))
      .leftJoin(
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
    if (!row) return null
    if (
      row.instanceRole !== 'instance_owner' &&
      row.instanceRole !== 'instance_admin' &&
      row.instanceRole !== 'user'
    ) {
      return null
    }
    if (
      row.workspaceRole !== null &&
      row.workspaceRole !== 'owner' &&
      row.workspaceRole !== 'editor' &&
      row.workspaceRole !== 'viewer'
    ) {
      return null
    }
    return {
      userId: row.userId,
      instanceRole: row.instanceRole as InstanceRole,
      workspaceId: row.workspaceId,
      workspaceRole: row.workspaceRole as WorkspaceRole | null,
    }
  }
}
