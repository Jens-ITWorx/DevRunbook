import type {
  ActiveAuthSession,
  AuthSessionRecord,
  AuthUserRecord,
} from '@devrunbook/application'
import type {
  DBAdapter,
  DBAdapterInstance,
  JoinOption,
  Where,
} from 'better-auth'

export interface AuthServicePort {
  findUserById(id: string): Promise<AuthUserRecord | null>
  findUserByEmail(email: string): Promise<AuthUserRecord | null>
  updateUser(
    id: string,
    update: Partial<
      Pick<
        AuthUserRecord,
        'displayName' | 'email' | 'emailVerified' | 'image' | 'passwordHash'
      >
    >,
  ): Promise<AuthUserRecord | null>
  createSession(input: {
    userId: string
    rawToken: string
    sourceIpHash?: string | null
    userAgentSummary?: string | null
  }): Promise<ActiveAuthSession | null>
  findActiveSession(rawToken: string): Promise<ActiveAuthSession | null>
  revokeSession(rawToken: string): Promise<boolean>
  revokeSessionsForUser(userId: string): Promise<number>
}

type Model = Record<string, unknown>
type CreateInput<T extends Model> = {
  model: string
  data: Omit<T, 'id'>
  select?: string[] | undefined
  forceAllowId?: boolean | undefined
}
type FindInput = {
  model: string
  where: Where[]
  select?: string[] | undefined
  join?: JoinOption | undefined
}
type FindManyInput = {
  model: string
  where?: Where[] | undefined
  limit?: number | undefined
  select?: string[] | undefined
  sortBy?: { field: string; direction: 'asc' | 'desc' } | undefined
  offset?: number | undefined
}
type UpdateInput = { model: string; where: Where[]; update: Model }

function equality(where: Where[], field: string): unknown {
  return where.find(
    (item) =>
      item.field === field &&
      (item.operator === undefined || item.operator === 'eq'),
  )?.value
}

function userModel(user: AuthUserRecord): Model {
  return {
    id: user.id,
    name: user.displayName,
    email: user.email,
    emailVerified: user.emailVerified,
    image: user.image,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}

function accountModel(user: AuthUserRecord): Model {
  return {
    id: user.id,
    accountId: user.id,
    providerId: 'credential',
    userId: user.id,
    password: user.passwordHash,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}

function sessionModel(session: AuthSessionRecord, rawToken: string): Model {
  return {
    id: session.id,
    userId: session.userId,
    token: rawToken,
    expiresAt: session.idleExpiresAt,
    createdAt: session.createdAt,
    updatedAt: session.lastSeenAt,
    ipAddress: null,
    userAgent: session.userAgentSummary,
  }
}

function requiredString(data: Model, key: string): string {
  const value = data[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Better Auth ${key} must be a non-empty string`)
  }
  return value
}

/**
 * Adapts Better Auth's protocol models to the application-owned auth store.
 * OAuth, public signup, verification storage, and session enumeration are
 * intentionally disabled by the web configuration; silently emulating those
 * models would weaken ADR-006.
 */
export function createDevRunbookAdapter(
  service: AuthServicePort,
): DBAdapterInstance {
  return () => {
    const adapter: DBAdapter = {
      id: 'devrunbook-application-owned',
      async create<T extends Model, R = T>({
        model,
        data,
      }: CreateInput<T>): Promise<R> {
        if (model === 'session') {
          const created = await service.createSession({
            userId: requiredString(data, 'userId'),
            rawToken: requiredString(data, 'token'),
            userAgentSummary:
              typeof data.userAgent === 'string'
                ? data.userAgent.slice(0, 256)
                : null,
          })
          if (!created) throw new Error('Session creation was denied')
          return sessionModel(created.session, created.rawToken) as R
        }
        if (model === 'account') {
          if (data.providerId !== 'credential') {
            throw new Error('Only credential accounts are supported')
          }
          const userId = requiredString(data, 'userId')
          const updated = await service.updateUser(userId, {
            passwordHash: requiredString(data, 'password'),
          })
          if (!updated) throw new Error('Credential owner does not exist')
          return accountModel(updated) as R
        }
        throw new Error(`Better Auth create model is disabled: ${model}`)
      },
      async findOne<T>({ model, where, join }: FindInput): Promise<T | null> {
        if (model === 'user') {
          const id = equality(where, 'id')
          const email = equality(where, 'email')
          const user =
            typeof id === 'string'
              ? await service.findUserById(id)
              : typeof email === 'string'
                ? await service.findUserByEmail(email)
                : null
          if (!user) return null
          const mapped = userModel(user)
          if (join?.account) mapped.account = [accountModel(user)]
          return mapped as T
        }
        if (model === 'account') {
          const providerId = equality(where, 'providerId')
          if (providerId !== undefined && providerId !== 'credential')
            return null
          const userId =
            equality(where, 'userId') ?? equality(where, 'accountId')
          const user =
            typeof userId === 'string'
              ? await service.findUserById(userId)
              : null
          return user ? (accountModel(user) as T) : null
        }
        if (model === 'session') {
          const token = equality(where, 'token')
          if (typeof token !== 'string') return null
          const active = await service.findActiveSession(token)
          if (!active) return null
          const mapped = sessionModel(active.session, token)
          if (join?.user) mapped.user = userModel(active.user)
          return mapped as T
        }
        return null
      },
      async findMany<T>({ model, where }: FindManyInput): Promise<T[]> {
        const filters = where ?? []
        if (model === 'account') {
          const userId = equality(filters, 'userId')
          const user =
            typeof userId === 'string'
              ? await service.findUserById(userId)
              : null
          return user ? ([accountModel(user)] as T[]) : []
        }
        if (model === 'session') {
          // Better Auth's deletion hooks first perform an exact-token
          // findMany lookup. Permit only that lookup; unfiltered session
          // enumeration remains disabled because bearer values are not stored.
          const token = equality(filters, 'token')
          if (typeof token !== 'string') return []
          const active = await service.findActiveSession(token)
          return active ? ([sessionModel(active.session, token)] as T[]) : []
        }
        return []
      },
      async count({
        model,
        where,
      }: {
        model: string
        where?: Where[] | undefined
      }) {
        const rows = await adapter.findMany({ model, where })
        return rows.length
      },
      async update<T>({
        model,
        where,
        update,
      }: UpdateInput): Promise<T | null> {
        if (model === 'user') {
          const id = equality(where, 'id')
          if (typeof id !== 'string') return null
          const allowed: Parameters<AuthServicePort['updateUser']>[1] = {}
          if (typeof update.name === 'string') allowed.displayName = update.name
          if (typeof update.email === 'string') allowed.email = update.email
          if (typeof update.emailVerified === 'boolean') {
            allowed.emailVerified = update.emailVerified
          }
          if (typeof update.image === 'string' || update.image === null) {
            allowed.image = update.image
          }
          const user = await service.updateUser(id, allowed)
          return user ? (userModel(user) as T) : null
        }
        if (model === 'account') {
          const userId =
            equality(where, 'userId') ?? equality(where, 'accountId')
          if (typeof userId !== 'string' || typeof update.password !== 'string')
            return null
          const user = await service.updateUser(userId, {
            passwordHash: update.password,
          })
          return user ? (accountModel(user) as T) : null
        }
        if (model === 'session') {
          const token = equality(where, 'token')
          if (typeof token !== 'string') return null
          const active = await service.findActiveSession(token)
          return active ? (sessionModel(active.session, token) as T) : null
        }
        return null
      },
      async updateMany({ model, where, update }) {
        const updated = await adapter.update({ model, where, update })
        return updated ? 1 : 0
      },
      async delete({ model, where }) {
        if (model !== 'session')
          throw new Error(`Better Auth delete model is disabled: ${model}`)
        const token = equality(where, 'token')
        if (typeof token === 'string') await service.revokeSession(token)
      },
      async deleteMany({ model, where }) {
        if (model !== 'session') {
          throw new Error(`Better Auth deleteMany model is disabled: ${model}`)
        }
        const userId = equality(where, 'userId')
        return typeof userId === 'string'
          ? service.revokeSessionsForUser(userId)
          : 0
      },
      async consumeOne() {
        return null
      },
      async incrementOne() {
        return null
      },
      async transaction(callback) {
        return callback(adapter)
      },
    }
    return adapter
  }
}

export const betterAuthModelMapping = {
  user: 'users',
  account: 'users.password_hash (credential-only virtual model)',
  session: 'auth_sessions (HMAC token digest)',
} as const
