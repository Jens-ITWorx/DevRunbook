import type {
  PasswordResetStore,
  PasswordResetTransaction,
} from '@devrunbook/application'
import { and, eq, gt, ilike, isNull } from 'drizzle-orm'

import { getDatabase } from '../../index'
import {
  auditEvents,
  authSessions,
  passwordResetTokens,
  users,
} from '../../schema'

type Database = ReturnType<typeof getDatabase>
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

class DrizzlePasswordResetTransaction implements PasswordResetTransaction {
  constructor(private readonly transaction: Transaction) {}

  async findActiveUserByEmail(email: string) {
    const [user] = await this.transaction
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(
        and(
          ilike(users.email, email),
          eq(users.status, 'active'),
          isNull(users.deletedAt),
        ),
      )
      .for('update')
      .limit(1)
    return user ?? null
  }

  async revokeUnusedTokens(userId: string, revokedAt: Date): Promise<number> {
    const rows = await this.transaction
      .update(passwordResetTokens)
      .set({ usedAt: revokedAt })
      .where(
        and(
          eq(passwordResetTokens.userId, userId),
          isNull(passwordResetTokens.usedAt),
        ),
      )
      .returning({ id: passwordResetTokens.id })
    return rows.length
  }

  async createToken(input: {
    userId: string
    tokenHash: string
    expiresAt: Date
    createdBy: string | null
    createdAt: Date
  }): Promise<{ id: string }> {
    const [token] = await this.transaction
      .insert(passwordResetTokens)
      .values(input)
      .returning({ id: passwordResetTokens.id })
    if (!token) throw new Error('Password reset token insert returned no row')
    return token
  }

  async hasConsumableToken(input: {
    tokenHash: string
    checkedAt: Date
  }): Promise<boolean> {
    const [token] = await this.transaction
      .select({ id: passwordResetTokens.id })
      .from(passwordResetTokens)
      .where(
        and(
          eq(passwordResetTokens.tokenHash, input.tokenHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, input.checkedAt),
        ),
      )
      .limit(1)
    return token !== undefined
  }

  async consumeValidToken(input: {
    tokenHash: string
    consumedAt: Date
  }): Promise<{ id: string; userId: string } | null> {
    const [token] = await this.transaction
      .update(passwordResetTokens)
      .set({ usedAt: input.consumedAt })
      .where(
        and(
          eq(passwordResetTokens.tokenHash, input.tokenHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, input.consumedAt),
        ),
      )
      .returning({
        id: passwordResetTokens.id,
        userId: passwordResetTokens.userId,
      })
    return token ?? null
  }

  async updatePassword(input: {
    userId: string
    passwordHash: string
    changedAt: Date
  }): Promise<boolean> {
    const rows = await this.transaction
      .update(users)
      .set({
        passwordHash: input.passwordHash,
        passwordChangedAt: input.changedAt,
        updatedAt: input.changedAt,
      })
      .where(
        and(
          eq(users.id, input.userId),
          eq(users.status, 'active'),
          isNull(users.deletedAt),
        ),
      )
      .returning({ id: users.id })
    return rows.length === 1
  }

  async revokeSessions(userId: string, revokedAt: Date): Promise<number> {
    const rows = await this.transaction
      .update(authSessions)
      .set({ revokedAt })
      .where(
        and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)),
      )
      .returning({ id: authSessions.id })
    return rows.length
  }

  async appendAuditEvent(input: {
    actorUserId: string | null
    action: 'user.password_reset.issued' | 'user.password_reset.completed'
    resourceId: string
    metadata: Readonly<Record<string, string | number>>
  }): Promise<void> {
    await this.transaction.insert(auditEvents).values({
      actorUserId: input.actorUserId,
      workspaceId: null,
      action: input.action,
      resourceType: 'user',
      resourceId: input.resourceId,
      outcome: 'success',
      metadataJson: input.metadata,
    })
  }
}

export class DrizzlePasswordResetStore implements PasswordResetStore {
  constructor(private readonly database: Database = getDatabase()) {}

  transaction<T>(
    work: (transaction: PasswordResetTransaction) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction((transaction) =>
      work(new DrizzlePasswordResetTransaction(transaction)),
    )
  }
}
