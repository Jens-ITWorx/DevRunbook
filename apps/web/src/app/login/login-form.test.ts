import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createSignInRequest,
  genericSignInFailure,
  postSignIn,
  returnTargetFromSearch,
  safeReturnTarget,
} from './login-form'

afterEach(() => vi.unstubAllGlobals())

describe('safeReturnTarget', () => {
  const origin = 'https://runbooks.example.test'

  it('preserves local paths, query strings, and fragments', () => {
    expect(safeReturnTarget('/playbooks?risk=high#results', origin)).toBe(
      '/playbooks?risk=high#results',
    )
    expect(
      returnTargetFromSearch('?returnTo=%2Fgenerated-tasks%3Fpage%3D2', origin),
    ).toBe('/generated-tasks?page=2')
  })

  it('rejects external, protocol-relative, encoded, and login-loop targets', () => {
    for (const target of [
      'https://attacker.example/steal',
      '//attacker.example/steal',
      '/%2f%2fattacker.example/steal',
      '/\\attacker.example/steal',
      '/login?returnTo=/login',
    ]) {
      expect(safeReturnTarget(target, origin)).toBe('/start')
    }
  })
})

describe('local sign-in request', () => {
  it('normalizes email without changing password bytes', () => {
    const formData = new FormData()
    formData.set('email', ' OWNER@EXAMPLE.TEST ')
    formData.set('password', ' password with intentional spaces ')

    expect(createSignInRequest(formData)).toEqual({
      email: 'owner@example.test',
      password: ' password with intentional spaces ',
    })
  })

  it('posts only to the local Better Auth email endpoint', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await postSignIn({ email: 'owner@example.test', password: 'private-value' })

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/sign-in/email',
      expect.objectContaining({ method: 'POST', credentials: 'same-origin' }),
    )
  })

  it('uses the same public failure for HTTP and network errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response('private server detail', { status: 401 }),
        ),
    )
    await expect(
      postSignIn({ email: 'unknown@example.test', password: 'wrong-value' }),
    ).rejects.toThrow(genericSignInFailure)

    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('network detail')),
    )
    await expect(
      postSignIn({ email: 'owner@example.test', password: 'private-value' }),
    ).rejects.toThrow(genericSignInFailure)
  })
})
