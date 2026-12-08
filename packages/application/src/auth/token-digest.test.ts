import { describe, expect, it } from 'vitest'
import { TokenDigester } from './token-digest'

describe('TokenDigester', () => {
  it('creates stable non-bearer digests and compares in constant-time primitives', () => {
    const digester = new TokenDigester(Buffer.alloc(32, 3))
    const token = 'a'.repeat(32)
    const digest = digester.digest(token)
    expect(digest).not.toContain(token)
    expect(digester.matches(token, digest)).toBe(true)
    expect(digester.matches('b'.repeat(32), digest)).toBe(false)
  })

  it('rejects weak pepper and low-entropy tokens', () => {
    expect(() => new TokenDigester(Buffer.alloc(16))).toThrow(
      /at least 32 bytes/,
    )
    expect(() => new TokenDigester(Buffer.alloc(32)).digest('short')).toThrow(
      /low-entropy/,
    )
  })
})
