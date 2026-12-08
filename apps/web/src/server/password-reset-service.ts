import {
  consumePasswordResetToken,
  isPasswordResetTokenConsumable,
  TokenDigester,
} from '@devrunbook/application'
import { DrizzlePasswordResetStore } from '@devrunbook/db'

import { hashDevRunbookPassword } from '@/auth/password-hash'

export function createPasswordResetService(
  environment: Record<string, string | undefined>,
) {
  const sessionSecret = environment.SESSION_SECRET
  const publicBaseUrl = environment.PUBLIC_BASE_URL
  if (!sessionSecret || sessionSecret.length < 32 || !publicBaseUrl) return null

  // Constructed lazily from the request path so builds never initialize the DB.
  const dependencies = {
    store: new DrizzlePasswordResetStore(),
    digester: new TokenDigester(Buffer.from(sessionSecret, 'utf8')),
  }
  return {
    publicBaseUrl,
    isConsumable: (rawToken: string) =>
      isPasswordResetTokenConsumable(dependencies, rawToken),
    hashPassword: hashDevRunbookPassword,
    consume: (input: { rawToken: string; betterAuthPasswordHash: string }) =>
      consumePasswordResetToken(dependencies, input),
  }
}
