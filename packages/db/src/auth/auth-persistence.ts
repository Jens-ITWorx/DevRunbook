import type {
  AuthPersistence,
  AuthSessionRecord,
  AuthUserRecord,
  CreateAuthSessionRecord,
} from '@devrunbook/application'
import { and, eq, ilike, isNull } from 'drizzle-orm'

import { getDatabase } from '../index'
import { authSessions, users } from '../schema'

type Database = ReturnType<typeof getDatabase>

function mapUser(row: typeof users.$inferSelect): AuthUserRecord {
  if (
    row.status !== 'active' &&
    row.status !== 'disabled' &&
    row.status !== 'pending_deletion'
  ) {
    throw new Error('Stored user has an invalid status')
  }
  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    passwordHash: row.passwordHash,
    emailVerified: row.emailVerified,
    image: row.image,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function mapSession(row: typeof authSessions.$inferSelect): AuthSessionRecord {
  return row
}

export class DrizzleAuthPersistence implements AuthPersistence {
  constructor(private readonly database: Database = getDatabase()) {}

  async findUserById(id: string): Promise<AuthUserRecord | null> {
    const [row] = await this.database
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .limit(1)
    return row ? mapUser(row) : null
  }

  async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
    const [row] = await this.database
      .select()
      .from(users)
      .where(and(ilike(users.email, email), isNull(users.deletedAt)))
      .limit(1)
    return row ? mapUser(row) : null
  }

  async updateUser(
    id: string,
    update: Partial<
      Pick<
        AuthUserRecord,
        'displayName' | 'email' | 'emailVerified' | 'image' | 'passwordHash'
      >
    >,
  ): Promise<AuthUserRecord | null> {
    const [row] = await this.database
      .update(users)
      .set({ ...update, updatedAt: new Date() })
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .returning()
    return row ? mapUser(row) : null
  }

  async createSession(
    input: CreateAuthSessionRecord,
  ): Promise<AuthSessionRecord> {
    const [row] = await this.database
      .insert(authSessions)
      .values(input)
      .returning()
    if (!row) throw new Error('Session insert did not return a row')
    return mapSession(row)
  }

  async findSessionByTokenHash(
    tokenHash: string,
  ): Promise<AuthSessionRecord | null> {
    const [row] = await this.database
      .select()
      .from(authSessions)
      .where(eq(authSessions.tokenHash, tokenHash))
      .limit(1)
    return row ? mapSession(row) : null
  }

  async touchSession(
    id: string,
    input: { lastSeenAt: Date; idleExpiresAt: Date },
  ): Promise<AuthSessionRecord | null> {
    const [row] = await this.database
      .update(authSessions)
      .set(input)
      .where(and(eq(authSessions.id, id), isNull(authSessions.revokedAt)))
      .returning()
    return row ? mapSession(row) : null
  }

  async revokeSessionByTokenHash(
    tokenHash: string,
    revokedAt: Date,
  ): Promise<boolean> {
    const rows = await this.database
      .update(authSessions)
      .set({ revokedAt })
      .where(
        and(
          eq(authSessions.tokenHash, tokenHash),
          isNull(authSessions.revokedAt),
        ),
      )
      .returning({ id: authSessions.id })
    return rows.length > 0
  }

  async revokeSessionsForUser(
    userId: string,
    revokedAt: Date,
  ): Promise<number> {
    const rows = await this.database
      .update(authSessions)
      .set({ revokedAt })
      .where(
        and(eq(authSessions.userId, userId), isNull(authSessions.revokedAt)),
      )
      .returning({ id: authSessions.id })
    return rows.length
  }
}
