import { describe, expect, it } from 'vitest'

import { TokenDigester } from '../token-digest'
import {
  consumePasswordResetToken,
  isPasswordResetTokenConsumable,
  issueOperatorPasswordResetToken,
  type PasswordResetStore,
  type PasswordResetTransaction,
} from './password-reset'

class MemoryTransaction implements PasswordResetTransaction {
  readonly user = { id: 'user-1', email: 'owner@example.test' }
  readonly tokens: Array<{
    id: string
    userId: string
    tokenHash: string
    expiresAt: Date
    usedAt: Date | null
  }> = []
  readonly audit: Array<{
    action: string
    metadata: Readonly<Record<string, string | number>>
  }> = []
  passwordHash = 'old-hash'
  revokedSessions = 0

  async findActiveUserByEmail(email: string) {
    return email === this.user.email ? this.user : null
  }
  async revokeUnusedTokens(userId: string, revokedAt: Date) {
    let count = 0
    for (const token of this.tokens) {
      if (token.userId === userId && token.usedAt === null) {
        token.usedAt = revokedAt
        count++
      }
    }
    return count
  }
  async createToken(input: {
    userId: string
    tokenHash: string
    expiresAt: Date
  }) {
    const token = {
      id: `token-${this.tokens.length + 1}`,
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      usedAt: null,
    }
    this.tokens.push(token)
    return { id: token.id }
  }
  async hasConsumableToken(input: { tokenHash: string; checkedAt: Date }) {
    return this.tokens.some(
      (candidate) =>
        candidate.tokenHash === input.tokenHash &&
        candidate.usedAt === null &&
        candidate.expiresAt > input.checkedAt,
    )
  }
  async consumeValidToken(input: { tokenHash: string; consumedAt: Date }) {
    const token = this.tokens.find(
      (candidate) =>
        candidate.tokenHash === input.tokenHash &&
        candidate.usedAt === null &&
        candidate.expiresAt > input.consumedAt,
    )
    if (!token) return null
    token.usedAt = input.consumedAt
    return { id: token.id, userId: token.userId }
  }
  async updatePassword(input: { passwordHash: string }) {
    this.passwordHash = input.passwordHash
    return true
  }
  async revokeSessions() {
    this.revokedSessions += 2
    return 2
  }
  async appendAuditEvent(input: {
    action: string
    metadata: Readonly<Record<string, string | number>>
  }) {
    this.audit.push(input)
  }
}

function fixture() {
  const transaction = new MemoryTransaction()
  const store: PasswordResetStore = {
    transaction: (work) => work(transaction),
  }
  return {
    transaction,
    dependencies: {
      store,
      digester: new TokenDigester(Buffer.alloc(32, 7)),
      now: () => new Date('2026-07-27T12:00:00.000Z'),
      generateToken: () => 'raw-operator-reset-token-with-entropy',
    },
  }
}

describe('password reset boundary', () => {
  it('returns one raw URL while storing only its digest and revoking prior tokens', async () => {
    const { dependencies, transaction } = fixture()
    transaction.tokens.push({
      id: 'old-token',
      userId: 'user-1',
      tokenHash: 'old-digest',
      expiresAt: new Date('2026-07-27T13:00:00.000Z'),
      usedAt: null,
    })

    const issued = await issueOperatorPasswordResetToken(dependencies, {
      email: ' Owner@Example.Test ',
      publicBaseUrl: 'https://runbook.example.test',
    })

    expect(issued.resetUrl).toBe(
      'https://runbook.example.test/reset-password#token=raw-operator-reset-token-with-entropy',
    )
    expect(transaction.tokens[0]?.usedAt).not.toBeNull()
    expect(transaction.tokens[1]?.tokenHash).not.toContain(
      'raw-operator-reset-token-with-entropy',
    )
    expect(transaction.audit[0]).toMatchObject({
      action: 'user.password_reset.issued',
      metadata: { channel: 'operator', revokedPriorTokens: 1 },
    })
  })

  it('consumes once, stores the Better Auth hash, revokes sessions and audits', async () => {
    const { dependencies, transaction } = fixture()
    const issued = await issueOperatorPasswordResetToken(dependencies, {
      email: 'owner@example.test',
      publicBaseUrl: 'https://runbook.example.test',
    })
    const rawToken = new URLSearchParams(
      new URL(issued.resetUrl).hash.slice(1),
    ).get('token')
    expect(rawToken).toBeTruthy()
    await expect(
      isPasswordResetTokenConsumable(dependencies, rawToken ?? ''),
    ).resolves.toBe(true)

    await consumePasswordResetToken(dependencies, {
      rawToken: rawToken ?? '',
      betterAuthPasswordHash: 'better-auth-produced-hash',
    })
    expect(transaction.passwordHash).toBe('better-auth-produced-hash')
    expect(transaction.revokedSessions).toBe(2)
    expect(transaction.audit[1]).toMatchObject({
      action: 'user.password_reset.completed',
      metadata: { revokedSessions: 2 },
    })
    await expect(
      consumePasswordResetToken(dependencies, {
        rawToken: rawToken ?? '',
        betterAuthPasswordHash: 'another-better-auth-hash',
      }),
    ).rejects.toMatchObject({ code: 'password_reset_token_invalid' })
    await expect(
      isPasswordResetTokenConsumable(dependencies, rawToken ?? ''),
    ).resolves.toBe(false)
  })

  it('rejects public URLs containing credentials before persistence', async () => {
    const { dependencies, transaction } = fixture()

    await expect(
      issueOperatorPasswordResetToken(dependencies, {
        email: 'owner@example.test',
        publicBaseUrl: 'https://operator:secret@runbook.example.test',
      }),
    ).rejects.toMatchObject({ code: 'password_reset_public_url_invalid' })
    expect(transaction.tokens).toEqual([])
  })
})
