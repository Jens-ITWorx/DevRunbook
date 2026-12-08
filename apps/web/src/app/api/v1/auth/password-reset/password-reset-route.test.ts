import { describe, expect, it, vi } from 'vitest'

import { handlePasswordResetPost } from './password-reset-route'

const token = 'a'.repeat(43)
const publicBaseUrl = 'https://runbook.example.test'

function request(origin = publicBaseUrl) {
  return new Request(`${publicBaseUrl}/api/v1/auth/password-reset`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({
      token,
      password: 'a secure password value',
      passwordConfirmation: 'a secure password value',
    }),
  })
}

function dependencies(
  overrides: Partial<Parameters<typeof handlePasswordResetPost>[1]> = {},
) {
  return {
    publicBaseUrl,
    isConsumable: vi.fn(async () => true),
    hashPassword: vi.fn(async () => 'better-auth-hash'),
    consume: vi.fn(async () => undefined),
    ...overrides,
  }
}

describe('password reset route boundary', () => {
  it('hashes only after preflight and consumes atomically', async () => {
    const deps = dependencies()
    const response = await handlePasswordResetPost(request(), deps)
    expect(response.status).toBe(200)
    expect(deps.isConsumable).toHaveBeenCalledWith(token)
    expect(deps.hashPassword).toHaveBeenCalledWith('a secure password value')
    expect(deps.consume).toHaveBeenCalledWith({
      rawToken: token,
      betterAuthPasswordHash: 'better-auth-hash',
    })
  })

  it('returns identical failures for invalid preflight and final replay race', async () => {
    const preflight = await handlePasswordResetPost(
      request(),
      dependencies({ isConsumable: vi.fn(async () => false) }),
    )
    const replay = await handlePasswordResetPost(
      request(),
      dependencies({
        consume: vi.fn(async () => Promise.reject(new Error('used'))),
      }),
    )
    expect(preflight.status).toBe(400)
    expect(replay.status).toBe(400)
    expect(await preflight.json()).toEqual(await replay.json())
  })

  it('rejects cross-origin requests before validation or hashing', async () => {
    const deps = dependencies()
    const response = await handlePasswordResetPost(
      request('https://attacker.example.test'),
      deps,
    )
    expect(response.status).toBe(403)
    expect(deps.isConsumable).not.toHaveBeenCalled()
    expect(deps.hashPassword).not.toHaveBeenCalled()
  })

  it('rejects oversized request bodies before preflight or hashing', async () => {
    const deps = dependencies()
    const oversized = request()
    oversized.headers.set('content-length', '4097')
    const response = await handlePasswordResetPost(oversized, deps)
    expect(response.status).toBe(400)
    expect(deps.isConsumable).not.toHaveBeenCalled()
    expect(deps.hashPassword).not.toHaveBeenCalled()
  })

  it('caps an oversized streamed body without a content length', async () => {
    const deps = dependencies()
    const oversized = new Request(
      `${publicBaseUrl}/api/v1/auth/password-reset`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: publicBaseUrl },
        body: ' '.repeat(4097),
      },
    )
    const response = await handlePasswordResetPost(oversized, deps)
    expect(response.status).toBe(400)
    expect(deps.isConsumable).not.toHaveBeenCalled()
    expect(deps.hashPassword).not.toHaveBeenCalled()
  })

  it('requires an application/json request body', async () => {
    const deps = dependencies()
    const invalidContentType = request()
    invalidContentType.headers.set('content-type', 'text/plain')
    const response = await handlePasswordResetPost(invalidContentType, deps)
    expect(response.status).toBe(400)
    expect(deps.isConsumable).not.toHaveBeenCalled()
  })
})
