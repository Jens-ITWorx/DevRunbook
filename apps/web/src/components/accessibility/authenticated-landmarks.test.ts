import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const authenticatedContent = [
  '../../app/account/page.tsx',
  '../../app/account/security/page.tsx',
  '../../app/composer/new/page.tsx',
  '../../app/management/page.tsx',
  '../../app/more/page.tsx',
  '../../app/runs/page.tsx',
  '../composer/generated-task-view.tsx',
  '../operations/operations-dashboard.tsx',
  '../prompt-lab/prompt-lab-editor.tsx',
  '../prompt-lab/prompt-lab-overview.tsx',
] as const

describe('authenticated page landmarks', () => {
  it('reserves the page-level main landmark for the app shell', () => {
    for (const relativePath of authenticatedContent) {
      const source = readFileSync(
        new URL(relativePath, import.meta.url),
        'utf8',
      )
      expect(source, relativePath).not.toMatch(/<\/?main\b/u)
    }
  })

  it('projects keyboard focus across full Start choices', () => {
    const styles = readFileSync(
      new URL('../start/quick-start.module.css', import.meta.url),
      'utf8',
    )
    expect(styles).toContain('.choice:has(input:focus-visible)')
    expect(styles).toContain('outline: 3px solid var(--accent)')
  })
})
