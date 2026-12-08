const maximumSetupBodyBytes = 16 * 1024

export class SetupRequestTooLargeError extends Error {
  constructor() {
    super(`Setup request must not exceed ${maximumSetupBodyBytes} bytes`)
    this.name = 'SetupRequestTooLargeError'
  }
}

function declaredLength(request: Request): number | null {
  const value = request.headers.get('content-length')
  if (value === null) return null
  if (!/^\d+$/u.test(value)) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : null
}

export async function readSetupJson(request: Request): Promise<unknown> {
  const length = declaredLength(request)
  if (length !== null && length > maximumSetupBodyBytes) {
    throw new SetupRequestTooLargeError()
  }

  if (!request.body) return JSON.parse('')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maximumSetupBodyBytes) {
        await reader.cancel()
        throw new SetupRequestTooLargeError()
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
}
