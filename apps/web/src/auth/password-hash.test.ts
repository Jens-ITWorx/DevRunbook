import { hashPassword as hashLegacyPassword } from 'better-auth/crypto'
import { describe, expect, it } from 'vitest'

import {
  hashDevRunbookPassword,
  passwordHashNeedsUpgrade,
  verifyDevRunbookPassword,
} from './password-hash'

describe('versioned password hashing', () => {
  it('creates a self-describing current hash and verifies exact password bytes', async () => {
    const hash = await hashDevRunbookPassword('correct-password-value')

    expect(hash).toMatch(
      /^\$devrunbook\$scrypt\$v1\$N=16384,r=16,p=1,dk=64\$[a-f0-9]{32}\$[a-f0-9]{128}$/u,
    )
    expect(passwordHashNeedsUpgrade(hash)).toBe(false)
    await expect(
      verifyDevRunbookPassword({ hash, password: 'correct-password-value' }),
    ).resolves.toBe(true)
    await expect(
      verifyDevRunbookPassword({ hash, password: 'incorrect-password-value' }),
    ).resolves.toBe(false)
  })

  it('accepts the pinned Better Auth legacy format and marks it for upgrade', async () => {
    const hash = await hashLegacyPassword('legacy-password-value')

    expect(passwordHashNeedsUpgrade(hash)).toBe(true)
    await expect(
      verifyDevRunbookPassword({ hash, password: 'legacy-password-value' }),
    ).resolves.toBe(true)
  })

  it('rejects malformed and unknown hashes without throwing', async () => {
    await expect(
      verifyDevRunbookPassword({ hash: 'unknown', password: 'value' }),
    ).resolves.toBe(false)
    await expect(
      verifyDevRunbookPassword({
        hash: '$devrunbook$scrypt$v1$N=16384,r=16,p=1,dk=64$bad$bad',
        password: 'value',
      }),
    ).resolves.toBe(false)
  })
})
