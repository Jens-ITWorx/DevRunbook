import { and, desc, eq, gt, isNull } from 'drizzle-orm'

import { getDatabase } from '../index'
import { auditEvents, authSessions } from '../schema'

type Database = ReturnType<typeof getDatabase>

export interface ManagedAuthSession {
  readonly id: string
  readonly createdAt: Date
  readonly lastSeenAt: Date
  readonly idleExpiresAt: Date
  readonly absoluteExpiresAt: Date
  readonly userAgentSummary: string | null
}

export class DrizzleSessionManagementStore {
  constructor(private readonly database: Database = getDatabase()) {}

  listActiveForUser(
    userId: string,
    now = new Date(),
  ): Promise<ManagedAuthSession[]> {
    return this.database
      .select({
        id: authSessions.id,
        createdAt: authSessions.createdAt,
        lastSeenAt: authSessions.lastSeenAt,
        idleExpiresAt: authSessions.idleExpiresAt,
        absoluteExpiresAt: authSessions.absoluteExpiresAt,
        userAgentSummary: authSessions.userAgentSummary,
      })
      .from(authSessions)
      .where(
        and(
          eq(authSessions.userId, userId),
          isNull(authSessions.revokedAt),
          gt(authSessions.idleExpiresAt, now),
          gt(authSessions.absoluteExpiresAt, now),
        ),
      )
      .orderBy(desc(authSessions.lastSeenAt))
  }

  async revokeOwned(input: {
    readonly actorUserId: string
    readonly sessionId: string
    readonly requestId: string
    readonly now?: Date
  }): Promise<boolean> {
    const now = input.now ?? new Date()
    return this.database.transaction(async (transaction) => {
      const rows = await transaction
        .update(authSessions)
        .set({ revokedAt: now })
        .where(
          and(
            eq(authSessions.id, input.sessionId),
            eq(authSessions.userId, input.actorUserId),
            isNull(authSessions.revokedAt),
          ),
        )
        .returning({ id: authSessions.id })
      if (rows.length !== 1) return false
      await transaction.insert(auditEvents).values({
        actorUserId: input.actorUserId,
        workspaceId: null,
        action: 'auth.session.revoked',
        resourceType: 'auth_session',
        resourceId: input.sessionId,
        requestId: input.requestId,
        outcome: 'success',
        metadataJson: {},
      })
      return true
    })
  }
}
