import { describe, expect, it } from 'vitest'

import { detectLocale, isPresentationMode } from './presentation-model'

describe('presentation preferences', () => {
  it('detects Dutch from the browser and defaults safely to English', () => {
    expect(detectLocale(undefined, 'nl-BE,nl;q=0.9,en;q=0.8')).toBe('nl')
    expect(detectLocale(undefined, 'fr-BE,en;q=0.8')).toBe('en')
    expect(detectLocale('en', 'nl-BE')).toBe('en')
  })

  it('accepts only governed presentation modes', () => {
    expect(isPresentationMode('simple')).toBe(true)
    expect(isPresentationMode('expert')).toBe(true)
    expect(isPresentationMode('advanced')).toBe(false)
  })
})
