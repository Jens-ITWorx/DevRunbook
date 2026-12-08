import { describe, expect, it } from 'vitest'

import { isThemePreference, resolveTheme } from './theme-model'

describe('theme model', () => {
  it('validates persisted preferences', () => {
    expect(isThemePreference('system')).toBe(true)
    expect(isThemePreference('sepia')).toBe(false)
  })

  it('resolves system without changing explicit preferences', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
    expect(resolveTheme('light', true)).toBe('light')
  })
})
