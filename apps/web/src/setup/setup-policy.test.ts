import { describe, expect, it } from 'vitest'

import {
  assertNonSecretConfiguration,
  authorizeBootstrap,
} from './setup-policy'

describe('first-run setup policy', () => {
  it('compares a configured bootstrap token and denies an incorrect value', () => {
    const request = new Request(
      'https://runbook.example.test/api/v1/instance/setup',
    )
    expect(authorizeBootstrap(request, 'correct-value', 'correct-value')).toBe(
      true,
    )
    expect(
      authorizeBootstrap(request, 'incorrect-value', 'correct-value'),
    ).toBe(false)
  })

  it('allows tokenless setup only from a direct loopback request', () => {
    expect(
      authorizeBootstrap(
        new Request('http://127.0.0.1:3000/api/v1/instance/setup'),
        '',
        undefined,
      ),
    ).toBe(true)
    expect(
      authorizeBootstrap(
        new Request('http://127.0.0.1:3000/api/v1/instance/setup', {
          headers: { 'x-forwarded-for': '127.0.0.1' },
        }),
        '',
        undefined,
      ),
    ).toBe(false)
  })

  it('rejects secret-like configuration fields but permits key versions', () => {
    expect(() =>
      assertNonSecretConfiguration({ integrationEncryptionKey: 'secret' }),
    ).toThrow('must not contain secret material')
    expect(() =>
      assertNonSecretConfiguration({ integrationEncryptionKeyVersion: 'v1' }),
    ).not.toThrow()
  })
})
