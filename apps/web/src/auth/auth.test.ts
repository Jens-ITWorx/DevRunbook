import type {
  ActiveAuthSession,
  AuthSessionRecord,
  AuthUserRecord,
} from '@devrunbook/application'
import { betterAuth } from 'better-auth'
import { hashPassword as hashLegacyPassword } from 'better-auth/crypto'
import { describe, expect, it, vi } from 'vitest'

import { createAuthOptions, disabledAuthPaths } from './auth'
import {
  createDevRunbookAdapter,
  type AuthServicePort,
} from './better-auth-adapter'
import { handleAuthRequest } from './csrf'
import { hashDevRunbookPassword } from './password-hash'

const environment = {
  SESSION_SECRET: 's'.repeat(32),
  PUBLIC_BASE_URL: 'https://runbook.example.test',
}

function user(passwordHash: string): AuthUserRecord {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'owner@example.test',
    displayName: 'Owner',
    passwordHash,
    emailVerified: true,
    image: null,
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  }
}

function serviceFixture(existingUser: AuthUserRecord | null): AuthServicePort {
  return {
    findUserById: vi.fn(async (id) =>
      existingUser?.id === id ? existingUser : null,
    ),
    findUserByEmail: vi.fn(async (email) =>
      existingUser?.email === email ? existingUser : null,
    ),
    updateUser: vi.fn(async () => existingUser),
    createSession: vi.fn(async ({ userId, rawToken }) => {
      if (!existingUser || existingUser.id !== userId) return null
      const session: AuthSessionRecord = {
        id: '00000000-0000-4000-8000-000000000002',
        userId,
        tokenHash: 'hmac-sha256:v1:redacted',
        createdAt: new Date(),
        lastSeenAt: new Date(),
        idleExpiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000),
        absoluteExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        revokedAt: null,
        sourceIpHash: null,
        userAgentSummary: null,
      }
      return {
        session,
        user: existingUser,
        rawToken,
      } satisfies ActiveAuthSession
    }),
    findActiveSession: vi.fn(async () => null),
    revokeSession: vi.fn(async () => true),
    revokeSessionsForUser: vi.fn(async () => 1),
  }
}

describe('Better Auth configuration', () => {
  it('pins secure cookie, password, CSRF/origin, expiry, and disabled-path policy', () => {
    const options = createAuthOptions(environment, serviceFixture(null))
    expect(options.emailAndPassword).toMatchObject({
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
    })
    expect(options.session).toMatchObject({
      expiresIn: 30 * 24 * 60 * 60,
      cookieCache: { enabled: false },
    })
    expect(options.advanced).toMatchObject({
      useSecureCookies: true,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
      },
    })
    expect(options.advanced?.disableCSRFCheck).not.toBe(true)
    expect(disabledAuthPaths).toContain('/list-sessions')
    expect(disabledAuthPaths).toContain('/sign-up/email')
  })

  it('returns the same public credential failure for unknown user and wrong password', async () => {
    const passwordHash = await hashDevRunbookPassword('correct-password-value')
    async function responseBody(service: AuthServicePort) {
      const auth = betterAuth(createAuthOptions(environment, service))
      const response = await auth.handler(
        new Request('https://runbook.example.test/api/auth/sign-in/email', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: 'https://runbook.example.test',
          },
          body: JSON.stringify({
            email: 'owner@example.test',
            password: 'incorrect-password-value',
          }),
        }),
      )
      return { status: response.status, body: await response.json() }
    }

    const missing = await responseBody(serviceFixture(null))
    const incorrect = await responseBody(serviceFixture(user(passwordHash)))
    expect(missing.status).toBe(401)
    expect(incorrect).toEqual(missing)
  })

  it('rejects a cross-origin credential request through Better Auth origin protection', async () => {
    const password = 'correct-password-value'
    const auth = betterAuth(
      createAuthOptions(
        environment,
        serviceFixture(user(await hashDevRunbookPassword(password))),
      ),
    )
    const signedIn = await auth.handler(
      new Request('https://runbook.example.test/api/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://runbook.example.test',
        },
        body: JSON.stringify({ email: 'owner@example.test', password }),
      }),
    )
    expect(signedIn.status).toBe(200)
    const setCookie = signedIn.headers.get('set-cookie')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Lax')
    expect(setCookie).toContain('Secure')
    const cookie = setCookie?.split(';', 1)[0]
    expect(cookie).toBeTruthy()
    const crossOriginRequest = new Request(
      'https://runbook.example.test/api/auth/sign-out',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://attacker.example.test',
          cookie: cookie ?? '',
        },
      },
    )
    const response = await handleAuthRequest(
      crossOriginRequest,
      auth.handler,
      environment.PUBLIC_BASE_URL,
    )
    expect(response.status).toBe(403)
  })

  it('upgrades an unversioned Better Auth hash after successful sign-in', async () => {
    const password = 'legacy-password-value'
    const existingUser = user(await hashLegacyPassword(password))
    const service = serviceFixture(existingUser)
    const auth = betterAuth(createAuthOptions(environment, service))

    const response = await auth.handler(
      new Request('https://runbook.example.test/api/auth/sign-in/email', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://runbook.example.test',
        },
        body: JSON.stringify({ email: existingUser.email, password }),
      }),
    )

    expect(response.status).toBe(200)
    expect(service.updateUser).toHaveBeenCalledWith(
      existingUser.id,
      expect.objectContaining({
        passwordHash: expect.stringMatching(/^\$devrunbook\$scrypt\$v1\$/u),
      }),
    )
  })
})

describe('Better Auth adapter', () => {
  it('returns the joined user required for session retrieval', async () => {
    const existingUser = user('[password-hash]')
    const service = serviceFixture(existingUser)
    const now = new Date()
    vi.mocked(service.findActiveSession).mockResolvedValue({
      rawToken: 'high-entropy-session-token',
      user: existingUser,
      session: {
        id: '00000000-0000-4000-8000-000000000002',
        userId: existingUser.id,
        tokenHash: 'hmac-sha256:v1:redacted',
        createdAt: now,
        lastSeenAt: now,
        idleExpiresAt: new Date(now.getTime() + 60_000),
        absoluteExpiresAt: new Date(now.getTime() + 120_000),
        revokedAt: null,
        sourceIpHash: null,
        userAgentSummary: null,
      },
    })
    const adapter = createDevRunbookAdapter(service)({})

    await expect(
      adapter.findOne({
        model: 'session',
        where: [{ field: 'token', value: 'high-entropy-session-token' }],
        join: { user: true },
      }),
    ).resolves.toMatchObject({
      token: 'high-entropy-session-token',
      user: { id: existingUser.id },
    })
  })

  it('turns protocol deletion into explicit session revocation', async () => {
    const service = serviceFixture(null)
    const adapter = createDevRunbookAdapter(service)({})
    await adapter.delete({
      model: 'session',
      where: [{ field: 'token', value: 'high-entropy-session-token' }],
    })
    expect(service.revokeSession).toHaveBeenCalledWith(
      'high-entropy-session-token',
    )
  })

  it('permits exact session lookup for delete hooks without enabling enumeration', async () => {
    const existingUser = user('[password-hash]')
    const service = serviceFixture(existingUser)
    const now = new Date()
    vi.mocked(service.findActiveSession).mockResolvedValue({
      rawToken: 'high-entropy-session-token',
      user: existingUser,
      session: {
        id: '00000000-0000-4000-8000-000000000002',
        userId: existingUser.id,
        tokenHash: 'hmac-sha256:v1:redacted',
        createdAt: now,
        lastSeenAt: now,
        idleExpiresAt: new Date(now.getTime() + 60_000),
        absoluteExpiresAt: new Date(now.getTime() + 120_000),
        revokedAt: null,
        sourceIpHash: null,
        userAgentSummary: null,
      },
    })
    const adapter = createDevRunbookAdapter(service)({})

    await expect(
      adapter.findMany({ model: 'session', where: [] }),
    ).resolves.toEqual([])
    await expect(
      adapter.findMany({
        model: 'session',
        where: [{ field: 'token', value: 'high-entropy-session-token' }],
      }),
    ).resolves.toHaveLength(1)
  })
})
