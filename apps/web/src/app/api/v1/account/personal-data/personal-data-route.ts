import { handleAuthRequest } from '../../../../../auth/csrf'

const maximumBodyBytes = 1_024

export interface PersonalDataRouteDependencies {
  readonly publicBaseUrl: string
  readonly resolveUserId: (headers: Headers) => Promise<string | null>
  readonly confirmPassword: (
    userId: string,
    password: string,
  ) => Promise<boolean>
  readonly exportForUser: (userId: string) => Promise<unknown | null>
  readonly anonymizeUser: (input: {
    readonly userId: string
    readonly requestId: string
  }) => Promise<boolean>
}

function error(
  status: number,
  code: string,
  message: string,
  requestId: string,
) {
  return Response.json({ error: { code, message, requestId } }, { status })
}

async function passwordFromRequest(request: Request) {
  if (
    request.headers.get('content-type')?.split(';', 1)[0]?.trim() !==
    'application/json'
  )
    return null
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > maximumBodyBytes) return null
  if (!request.body) return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let body = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > maximumBodyBytes) {
        await reader.cancel()
        return null
      }
      body += decoder.decode(chunk.value, { stream: true })
    }
    body += decoder.decode()
  } finally {
    reader.releaseLock()
  }
  try {
    const value: unknown = JSON.parse(body)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const record = value as Record<string, unknown>
    if (Object.keys(record).join(',') !== 'password') return null
    return typeof record.password === 'string' && record.password.length <= 128
      ? record.password
      : null
  } catch {
    return null
  }
}

async function authorizeSensitiveRequest(
  request: Request,
  dependencies: PersonalDataRouteDependencies,
  requestId: string,
) {
  const userId = await dependencies.resolveUserId(request.headers)
  if (!userId)
    return {
      response: error(
        401,
        'authentication_required',
        'Authentication is required',
        requestId,
      ),
    }
  const password = await passwordFromRequest(request)
  if (!password || !(await dependencies.confirmPassword(userId, password))) {
    return {
      response: error(
        403,
        'recent_authentication_required',
        'Password confirmation is required',
        requestId,
      ),
    }
  }
  return { userId }
}

export function handlePersonalDataExport(
  request: Request,
  dependencies: PersonalDataRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      const authorization = await authorizeSensitiveRequest(
        sameOriginRequest,
        dependencies,
        requestId,
      )
      if ('response' in authorization) return authorization.response
      const data = await dependencies.exportForUser(authorization.userId)
      if (!data) return error(404, 'not_found', 'User was not found', requestId)
      return new Response(JSON.stringify(data, null, 2), {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'content-disposition':
            'attachment; filename="devrunbook-personal-data.json"',
          'cache-control': 'no-store',
        },
      })
    },
    dependencies.publicBaseUrl,
    () => error(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}

export function handlePersonalDataDeletion(
  request: Request,
  dependencies: PersonalDataRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      const authorization = await authorizeSensitiveRequest(
        sameOriginRequest,
        dependencies,
        requestId,
      )
      if ('response' in authorization) return authorization.response
      const deleted = await dependencies.anonymizeUser({
        userId: authorization.userId,
        requestId,
      })
      if (!deleted) {
        return error(
          409,
          'deletion_not_permitted',
          'Personal data deletion is not permitted for this account',
          requestId,
        )
      }
      return new Response(null, { status: 204 })
    },
    dependencies.publicBaseUrl,
    () => error(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}
