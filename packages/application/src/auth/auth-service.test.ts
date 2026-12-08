import { describe, expect, it } from 'vitest'

import {
  AuthService,
  type AuthPersistence,
  type AuthSessionRecord,
  type AuthUserRecord,
  type CreateAuthSessionRecord,
} from './auth-service'
import { TokenDigester } from './token-digest'

class MemoryAuthPersistence implements AuthPersistence {
  readonly user: AuthUserRecord = {
    id: 'user-1',
    email: 'owner@example.test',
    displayName: 'Owner',
    passwordHash: 'hash',
    emailVerified: true,
    image: null,
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  }
  session: AuthSessionRecord | null = null

  async findUserById(id: string) {
    return id === this.user.id ? this.user : null
  }
  async findUserByEmail(email: string) {
    return email === this.user.email ? this.user : null
  }
  async updateUser() {
    return this.user
  }
  async createSession(input: CreateAuthSessionRecord) {
    this.session = { id: 'session-1', revokedAt: null, ...input }
    return this.session
  }
  async findSessionByTokenHash(tokenHash: string) {
    return this.session?.tokenHash === tokenHash ? this.session : null
  }
  async touchSession(
    id: string,
    input: { lastSeenAt: Date; idleExpiresAt: Date },
  ) {
    if (!this.session || this.session.id !== id) return null
    this.session = { ...this.session, ...input }
    return this.session
  }
  async revokeSessionByTokenHash(tokenHash: string, revokedAt: Date) {
    if (!this.session || this.session.tokenHash !== tokenHash) return false
    this.session = { ...this.session, revokedAt }
    return true
  }
  async revokeSessionsForUser(userId: string, revokedAt: Date) {
    if (!this.session || this.session.userId !== userId) return 0
    this.session = { ...this.session, revokedAt }
    return 1
  }
}

describe('AuthService', () => {
  it('stores only an HMAC digest and enforces sliding idle plus absolute expiry', async () => {
    const persistence = new MemoryAuthPersistence()
    let now = new Date('2026-01-01T00:00:00Z')
    const service = new AuthService(
      persistence,
      new TokenDigester(Buffer.alloc(32, 4)),
      () => now,
    )
    const rawToken = 'raw-session-token-with-enough-entropy'
    const created = await service.createSession({ userId: 'user-1', rawToken })
    expect(created?.rawToken).toBe(rawToken)
    expect(persistence.session?.tokenHash).not.toContain(rawToken)
    expect(persistence.session?.idleExpiresAt.toISOString()).toBe(
      '2026-01-01T12:00:00.000Z',
    )
    expect(persistence.session?.absoluteExpiresAt.toISOString()).toBe(
      '2026-01-31T00:00:00.000Z',
    )

    now = new Date('2026-01-01T11:00:00Z')
    await expect(service.findActiveSession(rawToken)).resolves.not.toBeNull()
    expect(persistence.session?.idleExpiresAt.toISOString()).toBe(
      '2026-01-01T23:00:00.000Z',
    )
  })

  it('revokes logout immediately and preserves the revocation timestamp', async () => {
    const persistence = new MemoryAuthPersistence()
    const now = new Date('2026-01-01T00:00:00Z')
    const service = new AuthService(
      persistence,
      new TokenDigester(Buffer.alloc(32, 5)),
      () => now,
    )
    const token = 'another-high-entropy-session-token'
    await service.createSession({ userId: 'user-1', rawToken: token })
    await expect(service.revokeSession(token)).resolves.toBe(true)
    expect(persistence.session?.revokedAt).toEqual(now)
    await expect(service.findActiveSession(token)).resolves.toBeNull()
  })
})
