import { describe, expect, it } from 'vitest'

import { assertStoredSecretEnvelope } from './gitea-integration-store'

describe('Gitea integration persistence envelope', () => {
  it('accepts only the fixed AES-GCM persistence shape', () => {
    expect(() =>
      assertStoredSecretEnvelope({
        envelopeVersion: 1,
        keyVersion: 'v1',
        nonce: Buffer.alloc(12, 1),
        ciphertext: Buffer.alloc(32, 2),
        authTag: Buffer.alloc(16, 3),
        lastFour: '1234',
      }),
    ).not.toThrow()
    expect(() =>
      assertStoredSecretEnvelope({
        envelopeVersion: 1,
        keyVersion: 'v1',
        nonce: Buffer.alloc(11),
        ciphertext: Buffer.alloc(1),
        authTag: Buffer.alloc(16),
        lastFour: '123',
      }),
    ).toThrow('Encrypted integration secret envelope is invalid')
  })
})
