import { handleAuthRequest } from '../../../../../auth/csrf'
import { genericPasswordResetFailure } from '../../../../reset-password/reset-password-form'

const maximumBodyBytes = 4_096
const tokenPattern = /^[A-Za-z0-9_-]{32,512}$/u

export interface PasswordResetRouteDependencies {
  readonly publicBaseUrl: string
  readonly isConsumable: (rawToken: string) => Promise<boolean>
  readonly hashPassword: (password: string) => Promise<string>
  readonly consume: (input: {
    rawToken: string
    betterAuthPasswordHash: string
  }) => Promise<void>
}

function genericFailure() {
  return Response.json(
    { code: 'PASSWORD_RESET_FAILED', message: genericPasswordResetFailure },
    { status: 400 },
  )
}

function readLength(request: Request): number | null {
  const header = request.headers.get('content-length')
  if (header === null) return null
  const parsed = Number(header)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

async function readBoundedBody(request: Request): Promise<string | null> {
  if (!request.body) return ''
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let byteLength = 0
  let text = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) return text + decoder.decode()
      byteLength += chunk.value.byteLength
      if (byteLength > maximumBodyBytes) {
        await reader.cancel()
        return null
      }
      text += decoder.decode(chunk.value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}

async function parseRequest(request: Request) {
  if (
    request.headers.get('content-type')?.split(';', 1)[0]?.trim() !==
    'application/json'
  ) {
    return null
  }
  const declaredLength = readLength(request)
  if (declaredLength !== null && declaredLength > maximumBodyBytes) return null
  const text = await readBoundedBody(request)
  if (text === null) return null
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  if (keys.join(',') !== 'password,passwordConfirmation,token') return null
  if (
    typeof record.token !== 'string' ||
    !tokenPattern.test(record.token) ||
    typeof record.password !== 'string' ||
    record.password.length < 12 ||
    record.password.length > 128 ||
    record.passwordConfirmation !== record.password
  ) {
    return null
  }
  return { token: record.token, password: record.password }
}

export function handlePasswordResetPost(
  request: Request,
  dependencies: PasswordResetRouteDependencies,
): Promise<Response> {
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      const parsed = await parseRequest(sameOriginRequest)
      if (!parsed) return genericFailure()
      try {
        // Cheap HMAC/database preflight prevents untrusted random tokens from
        // triggering the intentionally expensive password hashing operation.
        if (!(await dependencies.isConsumable(parsed.token))) {
          return genericFailure()
        }
        const betterAuthPasswordHash = await dependencies.hashPassword(
          parsed.password,
        )
        await dependencies.consume({
          rawToken: parsed.token,
          betterAuthPasswordHash,
        })
        return Response.json({ success: true })
      } catch {
        // Final consume is authoritative. Races, expiry, replay, and unavailable
        // users intentionally share the same public response as preflight.
        return genericFailure()
      }
    },
    dependencies.publicBaseUrl,
  )
}
