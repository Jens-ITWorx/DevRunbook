import { describe, expect, it } from 'vitest'

import { getLifecycleLabel, getRiskLabel, getSourceLabel } from './badges'

describe('badge labels', () => {
  it('provides complete human-readable labels for terse catalog values', () => {
    expect(getRiskLabel('moderate')).toBe('Moderate risk')
    expect(getLifecycleLabel('battle-tested')).toBe('Battle-tested')
    expect(getSourceLabel('built_in')).toBe('Built-in')
  })
})
