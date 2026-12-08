import { afterEach, describe, expect, it, vi } from 'vitest'

import { POST } from './route'

const origin = 'https://runbook.example.test'

afterEach(() => vi.unstubAllEnvs())

function request(body: unknown, requestOrigin = origin) {
  return new Request(`${origin}/api/v1/presentation/locale`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: requestOrigin,
    },
    body: JSON.stringify(body),
  })
}

describe('public locale preference', () => {
  it('sets one secure, HTTP-only locale cookie without requiring an account', async () => {
    vi.stubEnv('PUBLIC_BASE_URL', origin)
    const response = await POST(request({ locale: 'nl' }))

    expect(response.status).toBe(204)
    expect(response.headers.get('set-cookie')).toContain(
      'devrunbook_locale=nl; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly; Secure',
    )
  })

  it('rejects unsupported locales and cross-origin writes', async () => {
    vi.stubEnv('PUBLIC_BASE_URL', origin)
    await expect(POST(request({ locale: 'fr' }))).resolves.toMatchObject({
      status: 422,
    })
    await expect(
      POST(request({ locale: 'en' }, 'https://attacker.example.test')),
    ).resolves.toMatchObject({ status: 403 })
  })
})
