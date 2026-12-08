import { createHash, timingSafeEqual } from 'node:crypto'

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}

export function authorizeBootstrap(
  request: Request,
  suppliedToken: string,
  configuredToken: string | undefined,
): boolean {
  if (configuredToken) {
    return timingSafeEqual(digest(suppliedToken), digest(configuredToken))
  }

  const hostname = new URL(request.url).hostname.replace(/^\[|\]$/gu, '')
  const forwarded =
    request.headers.has('forwarded') || request.headers.has('x-forwarded-for')
  return !forwarded && ['127.0.0.1', '::1', 'localhost'].includes(hostname)
}

const secretKeyPattern =
  /(?:password|secret|token|authorization|api[-_]?key|encryption[-_]?key)$/iu

export function assertNonSecretConfiguration(
  value: unknown,
  path = 'configuration',
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertNonSecretConfiguration(item, `${path}[${index}]`),
    )
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, item] of Object.entries(value)) {
    if (secretKeyPattern.test(key) && !/version$/iu.test(key)) {
      throw new Error(`${path}.${key} must not contain secret material`)
    }
    assertNonSecretConfiguration(item, `${path}.${key}`)
  }
}
