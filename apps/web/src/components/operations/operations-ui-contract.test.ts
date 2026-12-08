import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const dashboard = readFileSync(
  new URL('./operations-dashboard.tsx', import.meta.url),
  'utf8',
)
const styles = readFileSync(
  new URL('./operations.module.css', import.meta.url),
  'utf8',
)

describe('operations UI contract', () => {
  it('uses semantic, keyboard-visible queue and audit controls with explicit degraded state', () => {
    expect(dashboard).toContain('<table>')
    expect(dashboard).toContain('<th scope="col">')
    expect(dashboard).toContain('tabIndex={0}')
    expect(dashboard).toContain('role="alert"')
    expect(dashboard).toContain('aria-live="polite"')
    expect(dashboard).toContain('Safe failure')
    expect(dashboard).toContain('Veilige fout')
    expect(dashboard).toContain('Wachtrij en controlehistoriek')
    expect(dashboard).not.toContain('dangerouslySetInnerHTML')
    expect(styles).toContain(':focus-visible')
    expect(styles).toMatch(/\.page\s*\{[^}]*min-width:\s*0;/su)
    expect(styles).toMatch(/\.tableScroll\s*\{[^}]*min-width:\s*0;/su)
    expect(styles).toContain('contain: inline-size paint')
    expect(styles).toContain('grid-template-columns: auto minmax(0, 1fr)')
    expect(styles).toMatch(/\.srOnly\s*\{[^}]*left:\s*0;/su)
    expect(styles).toContain('@media (max-width: 600px)')
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)')
  })
})
