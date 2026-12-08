import { randomBytes } from 'node:crypto'

import { DomainError } from '@devrunbook/domain'

import type { TokenDigester } from '../token-digest'

export interface PasswordResetUser {
  readonly id: string
  readonly email: string
}

export interface PasswordResetTransaction {
  findActiveUserByEmail(email: string): Promise<PasswordResetUser | null>
  revokeUnusedTokens(userId: string, revokedAt: Date): Promise<number>
  createToken(input: {
    userId: string
    tokenHash: string
    expiresAt: Date
    createdBy: string | null
    createdAt: Date
  }): Promise<{ id: string }>
  hasConsumableToken(input: {
    tokenHash: string
    checkedAt: Date
  }): Promise<boolean>
  consumeValidToken(input: {
    tokenHash: string
    consumedAt: Date
  }): Promise<{ id: string; userId: string } | null>
  updatePassword(input: {
    userId: string
    passwordHash: string
    changedAt: Date
  }): Promise<boolean>
  revokeSessions(userId: string, revokedAt: Date): Promise<number>
  appendAuditEvent(input: {
    actorUserId: string | null
    action: 'user.password_reset.issued' | 'user.password_reset.completed'
    resourceId: string
    metadata: Readonly<Record<string, string | number>>
  }): Promise<void>
}

export interface PasswordResetStore {
  transaction<T>(
    work: (transaction: PasswordResetTransaction) => Promise<T>,
  ): Promise<T>
}

export interface PasswordResetDependencies {
  readonly store: PasswordResetStore
  readonly digester: TokenDigester
  readonly now?: () => Date
  readonly generateToken?: () => string
}

export interface IssueOperatorPasswordResetRequest {
  readonly email: string
  readonly publicBaseUrl: string
  readonly createdBy?: string | null
  readonly expiresInSeconds?: number
}

export interface IssuedPasswordReset {
  /** Contains the secret once; never persist or log this URL. */
  readonly resetUrl: string
  readonly expiresAt: Date
}

export interface ConsumePasswordResetRequest {
  readonly rawToken: string
  /** Must be produced by the configured local-identity password hasher. */
  readonly betterAuthPasswordHash: string
}

export async function isPasswordResetTokenConsumable(
  dependencies: PasswordResetDependencies,
  rawToken: string,
): Promise<boolean> {
  let tokenHash: string
  try {
    tokenHash = dependencies.digester.digest(rawToken)
  } catch {
    return false
  }
  const checkedAt = dependencies.now?.() ?? new Date()
  return dependencies.store.transaction((transaction) =>
    transaction.hasConsumableToken({ tokenHash, checkedAt }),
  )
}

const defaultExpirySeconds = 30 * 60

function normalizedEmail(email: string): string {
  const normalized = email.trim().toLowerCase()
  if (!normalized.includes('@') || normalized.length > 320) {
    throw new DomainError(
      'password_reset_email_invalid',
      'A valid user email is required',
    )
  }
  return normalized
}

function expirySeconds(value = defaultExpirySeconds): number {
  if (!Number.isInteger(value) || value < 300 || value > 3_600) {
    throw new DomainError(
      'password_reset_expiry_invalid',
      'Password reset expiry must be between 5 and 60 minutes',
    )
  }
  return value
}

export async function issueOperatorPasswordResetToken(
  dependencies: PasswordResetDependencies,
  request: IssueOperatorPasswordResetRequest,
): Promise<IssuedPasswordReset> {
  const now = dependencies.now?.() ?? new Date()
  const rawToken = (
    dependencies.generateToken ?? (() => randomBytes(32).toString('base64url'))
  )()
  const tokenHash = dependencies.digester.digest(rawToken)
  const expiresAt = new Date(
    now.getTime() + expirySeconds(request.expiresInSeconds) * 1_000,
  )
  const publicBaseUrl = new URL(request.publicBaseUrl)
  if (
    publicBaseUrl.protocol !== 'https:' &&
    publicBaseUrl.protocol !== 'http:'
  ) {
    throw new DomainError(
      'password_reset_public_url_invalid',
      'Password reset public URL must use HTTP or HTTPS',
    )
  }
  if (publicBaseUrl.username || publicBaseUrl.password) {
    throw new DomainError(
      'password_reset_public_url_invalid',
      'Password reset public URL must not contain credentials',
    )
  }
  const resetUrl = new URL('/reset-password', publicBaseUrl)
  resetUrl.hash = new URLSearchParams({ token: rawToken }).toString()

  await dependencies.store.transaction(async (transaction) => {
    const user = await transaction.findActiveUserByEmail(
      normalizedEmail(request.email),
    )
    if (!user) {
      throw new DomainError(
        'password_reset_user_unavailable',
        'No active user is available for password reset',
      )
    }
    const revokedPriorTokens = await transaction.revokeUnusedTokens(
      user.id,
      now,
    )
    const token = await transaction.createToken({
      userId: user.id,
      tokenHash,
      expiresAt,
      createdBy: request.createdBy ?? null,
      createdAt: now,
    })
    await transaction.appendAuditEvent({
      actorUserId: request.createdBy ?? null,
      action: 'user.password_reset.issued',
      resourceId: user.id,
      metadata: {
        channel: request.createdBy ? 'administrator' : 'operator',
        tokenId: token.id,
        revokedPriorTokens,
        expiresInSeconds: expirySeconds(request.expiresInSeconds),
      },
    })
  })

  return Object.freeze({ resetUrl: resetUrl.toString(), expiresAt })
}

export async function consumePasswordResetToken(
  dependencies: PasswordResetDependencies,
  request: ConsumePasswordResetRequest,
): Promise<void> {
  if (request.betterAuthPasswordHash.trim().length === 0) {
    throw new DomainError(
      'password_reset_hash_missing',
      'A local-identity password hash is required',
    )
  }
  const now = dependencies.now?.() ?? new Date()
  const tokenHash = dependencies.digester.digest(request.rawToken)

  await dependencies.store.transaction(async (transaction) => {
    const token = await transaction.consumeValidToken({
      tokenHash,
      consumedAt: now,
    })
    if (!token) {
      throw new DomainError(
        'password_reset_token_invalid',
        'Password reset token is invalid, expired or already used',
      )
    }
    if (
      !(await transaction.updatePassword({
        userId: token.userId,
        passwordHash: request.betterAuthPasswordHash,
        changedAt: now,
      }))
    ) {
      throw new DomainError(
        'password_reset_user_unavailable',
        'No active user is available for password reset',
      )
    }
    const revokedSessions = await transaction.revokeSessions(token.userId, now)
    await transaction.appendAuditEvent({
      actorUserId: token.userId,
      action: 'user.password_reset.completed',
      resourceId: token.userId,
      metadata: { tokenId: token.id, revokedSessions },
    })
  })
}
