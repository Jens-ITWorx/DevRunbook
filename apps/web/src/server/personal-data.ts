import { DrizzlePersonalDataStore } from '@devrunbook/db'

import { getAuth } from '../auth/auth'
import { verifyDevRunbookPassword } from '../auth/password-hash'

export function createPersonalDataDependencies() {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  const store = new DrizzlePersonalDataStore()
  return {
    publicBaseUrl,
    async resolveUserId(headers: Headers) {
      const session = await getAuth().api.getSession({ headers })
      return session?.user.id ?? null
    },
    async confirmPassword(userId: string, password: string) {
      const record = await store.authenticationRecord(userId)
      return record
        ? verifyDevRunbookPassword({ hash: record.passwordHash, password })
        : false
    },
    exportForUser: (userId: string) => store.exportForUser(userId),
    anonymizeUser: (input: { userId: string; requestId: string }) =>
      store.anonymizeUser(input),
  }
}
