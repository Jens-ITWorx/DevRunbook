import { describe, expect, it } from 'vitest'

import { digestRepositoryEvidence } from './repository-snapshot-store'

describe('repository snapshot persistence', () => {
  it('digests canonical evidence independently of object key order', () => {
    expect(digestRepositoryEvidence({ b: [2, 1], a: 'value' })).toBe(
      digestRepositoryEvidence({ a: 'value', b: [2, 1] }),
    )
    expect(digestRepositoryEvidence({ a: 'other', b: [2, 1] })).not.toBe(
      digestRepositoryEvidence({ a: 'value', b: [2, 1] }),
    )
  })

  it('rejects non-JSON evidence before persistence', () => {
    expect(() => digestRepositoryEvidence({ value: Number.NaN })).toThrow(
      'evidence must be finite JSON data',
    )
  })
})
