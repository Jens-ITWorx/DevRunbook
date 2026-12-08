import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const editor = readFileSync(
  new URL('./prompt-lab-editor.tsx', import.meta.url),
  'utf8',
)
const importer = readFileSync(
  new URL('./prompt-lab-import.tsx', import.meta.url),
  'utf8',
)
const styles = readFileSync(
  new URL('./prompt-lab.module.css', import.meta.url),
  'utf8',
)

describe('Prompt Lab UI contract', () => {
  it('surfaces every governed authoring panel without inventing evidence', () => {
    for (const label of [
      'Package files',
      'Manifest and prompt',
      'Schema &amp; semantic problems',
      'Prompt preview',
      'Example cases',
      'Evaluation results',
      'Version diff',
      'Changelog &amp; publish',
    ]) {
      expect(editor).toContain(label)
    }
    expect(editor).toContain('No persisted evaluation result exists')
    expect(editor).toContain('Rendered prompt digest')
    expect(editor).toContain(
      "change.area}: {change.changed ? 'changed' : 'unchanged'}",
    )
    expect(editor).toContain('Record review evidence')
    expect(editor).toContain('Publish as reviewed')
    expect(editor).toContain('/review`')
    expect(editor).toContain('/publish`')
    expect(editor).toContain('Create next draft version')
    expect(editor).not.toContain('dangerouslySetInnerHTML')
  })

  it('uses optimistic-concurrency update and raw ZIP import contracts', () => {
    expect(editor).toContain("method: 'PUT'")
    expect(editor).toContain("'if-match': etag")
    expect(editor).toContain('Saving atomically replaces and revalidates')
    expect(importer).toContain("'/api/v1/playbook-imports'")
    expect(importer).toContain("'content-type': 'application/zip'")
    expect(importer).toContain('Archive not imported')
    expect(importer).toContain('Archief niet geïmporteerd')
    expect(importer).toContain('Als concept importeren')
  })

  it('includes narrow, compact and reduced-motion treatments', () => {
    expect(styles).toContain('@media (max-width: 1180px)')
    expect(styles).toContain('@media (max-width: 650px)')
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)')
  })

  it('formats server-rendered byte counts with an explicit locale', () => {
    expect(editor).toContain("new Intl.NumberFormat('en-US')")
    expect(editor).not.toContain('sizeBytes.toLocaleString()')
  })
})
