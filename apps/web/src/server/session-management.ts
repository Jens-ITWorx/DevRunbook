import { DrizzleSessionManagementStore } from '@devrunbook/db'

import { getAuth } from '../auth/auth'
import type { SessionRouteDependencies } from '../app/api/v1/auth/sessions/session-route'

export function createSessionRouteDependencies(): SessionRouteDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  const store = new DrizzleSessionManagementStore()
  return {
    publicBaseUrl,
    async resolveIdentity(headers) {
      const session = await getAuth().api.getSession({ headers })
      return session
        ? { userId: session.user.id, sessionId: session.session.id }
        : null
    },
    listActive: (userId) => store.listActiveForUser(userId),
    revokeOwned: (input) => store.revokeOwned(input),
  }
}
