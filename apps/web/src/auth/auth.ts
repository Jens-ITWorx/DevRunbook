import { AuthService, TokenDigester } from '@devrunbook/application'
import { DrizzleAuthPersistence } from '@devrunbook/db'
import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { createAuthMiddleware } from 'better-auth/api'

import { createDevRunbookAdapter } from './better-auth-adapter'
import type { AuthServicePort } from './better-auth-adapter'
import {
  hashDevRunbookPassword,
  passwordHashNeedsUpgrade,
  verifyDevRunbookPassword,
} from './password-hash'

export const disabledAuthPaths = [
  '/sign-up/email',
  '/request-password-reset',
  '/reset-password',
  '/change-password',
  '/set-password',
  '/delete-user',
  '/link-social',
  '/list-sessions',
  '/revoke-session',
  '/revoke-sessions',
  '/revoke-other-sessions',
] as const

export function createAuthOptions(
  environment: Record<string, string | undefined> = process.env,
  providedService?: AuthServicePort,
): BetterAuthOptions {
  const secret = environment.SESSION_SECRET
  const baseURL = environment.PUBLIC_BASE_URL
  if (!secret || secret.length < 32)
    throw new Error('SESSION_SECRET must contain at least 32 characters')
  if (!baseURL) throw new Error('PUBLIC_BASE_URL is required')
  const secure = new URL(baseURL).protocol === 'https:'
  const service =
    providedService ??
    new AuthService(
      new DrizzleAuthPersistence(),
      new TokenDigester(Buffer.from(secret, 'utf8')),
    )
  return {
    appName: 'DevRunbook',
    baseURL,
    secret,
    database: createDevRunbookAdapter(service),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      password: {
        hash: hashDevRunbookPassword,
        verify: verifyDevRunbookPassword,
      },
    },
    session: {
      expiresIn: 30 * 24 * 60 * 60,
      updateAge: 60 * 60,
      cookieCache: { enabled: false },
    },
    advanced: {
      useSecureCookies: secure,
      cookiePrefix: 'devrunbook',
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure,
        path: '/',
      },
    },
    trustedOrigins: [new URL(baseURL).origin],
    hooks: {
      after: createAuthMiddleware(async (context) => {
        if (context.path !== '/sign-in/email' || !context.context.newSession) {
          return
        }
        const password = (context.body as { password?: unknown } | undefined)
          ?.password
        if (typeof password !== 'string') return
        const user = await service.findUserById(
          context.context.newSession.user.id,
        )
        if (!user || !passwordHashNeedsUpgrade(user.passwordHash)) return
        const passwordHash = await hashDevRunbookPassword(password)
        await service.updateUser(user.id, { passwordHash })
      }),
    },
    disabledPaths: [...disabledAuthPaths],
    rateLimit: {
      enabled: true,
      window: 60,
      max: 10,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
      },
    },
    telemetry: { enabled: false },
  }
}

let auth: ReturnType<typeof betterAuth> | undefined

export function getAuth() {
  auth ??= betterAuth(createAuthOptions())
  return auth
}
