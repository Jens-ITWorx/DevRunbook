import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const detail = readFileSync(
  new URL('./playbook-detail.tsx', import.meta.url),
  'utf8',
)
const favorite = readFileSync(
  new URL('./detail-favorite-button.tsx', import.meta.url),
  'utf8',
)

describe('playbook detail presentation', () => {
  it('presents the complete detail and favorite action in Dutch and English', () => {
    expect(detail).toContain("t('Back to Library', 'Terug naar bibliotheek')")
    expect(detail).toContain("t('Intent and outcome', 'Doel en resultaat')")
    expect(detail).toContain(
      "t('Validation requirements', 'Controlevereisten')",
    )
    expect(detail).toContain("t('Version history', 'Versiehistoriek')")
    expect(favorite).toContain('Taak verwijderd uit bewaarde taken.')
  })
})
