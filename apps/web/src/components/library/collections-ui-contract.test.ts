import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const source = readFileSync(
  new URL('./collections-manager.tsx', import.meta.url),
  'utf8',
)

describe('collections UI contract', () => {
  it('supports named creation and accessible add/remove controls', () => {
    expect(source).toContain('Create a collection')
    expect(source).toContain('`Playbooks in ${collection.name}`')
    expect(source).toContain('Verzameling maken')
    expect(source).toContain('`Taken in ${collection.name}`')
    expect(source).toContain("included ? 'PUT' : 'DELETE'")
    expect(source).toContain('type="checkbox"')
    expect(source).toContain('encodeURIComponent(collectionId)')
    expect(source).toContain('encodeURIComponent(playbookId)')
  })

  it('preserves favorite context and announces failures and outcomes', () => {
    expect(source).toContain('Saved favorite')
    expect(source).toContain('Bewaarde favoriet')
    expect(source).toContain('aria-live="polite"')
    expect(source).toContain('role="alert"')
    expect(source).toContain('setCollections(previous)')
    expect(source).not.toContain('dangerouslySetInnerHTML')
  })
})
