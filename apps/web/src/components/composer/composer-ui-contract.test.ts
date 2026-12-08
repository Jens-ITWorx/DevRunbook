import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

const componentRoot = path.resolve(import.meta.dirname)

describe('guided composer UI contract', () => {
  it('keeps immutable generation explicit and separate from export controls', async () => {
    const workspace = await readFile(
      path.join(componentRoot, 'composer-workspace.tsx'),
      'utf8',
    )
    expect(workspace).toContain('Generate immutable task')
    expect(workspace).toContain('role="tablist"')
    expect(workspace).toContain('aria-live="polite"')
    expect(workspace).toContain('Rebase local changes after review')
    expect(workspace).toContain('lastRenderDigest: previewDigest')
    expect(workspace).toContain("'x-devrunbook-draft-id': initialDraft.id")
    expect(workspace).toContain('disabled={!canWrite}')
    expect(workspace).toContain('historical revision')
    expect(workspace).toContain('Allowable change types')
    expect(workspace).not.toMatch(/Download Markdown|Run Pack ZIP|Copy prompt/u)
    expect(workspace).not.toContain('dangerouslySetInnerHTML')
    expect(workspace).toContain('simpleCopy.taskPreparation')
    expect(workspace).not.toContain('<main className={styles.simpleComposer}>')
    expect(workspace).not.toContain('<main className={styles.threePane}')
  })

  it('renders generated tasks as read-only plain text through the authenticated route', async () => {
    const [view, page, layout, styles] = await Promise.all([
      readFile(path.join(componentRoot, 'generated-task-view.tsx'), 'utf8'),
      readFile(
        path.join(componentRoot, '../../app/runs/[runId]/page.tsx'),
        'utf8',
      ),
      readFile(path.join(componentRoot, '../../app/runs/layout.tsx'), 'utf8'),
      readFile(
        path.join(componentRoot, 'composer-workspace.module.css'),
        'utf8',
      ),
    ])
    expect(view).toContain("nl ? 'Alleen-lezen' : 'Read-only'")
    expect(view).toContain('<pre')
    expect(view).toContain("'Taak kopiëren'")
    expect(view).toContain("'Copy task'")
    expect(view).toContain("document.execCommand('copy')")
    expect(view).toContain('Generate Markdown')
    expect(view).toContain('Generate Run Pack ZIP')
    expect(view).toContain('Generate AGENTS.md recommendation')
    expect(view).toContain('Artifact history')
    expect(view).toContain('/api/v1/artifacts/')
    expect(view).toContain('/api/v1/run-pack-imports')
    expect(view).toMatch(/without extracting\s+it/u)
    expect(view).toContain('never overwrites AGENTS.md')
    expect(view).toContain('Viewer access can copy the prompt')
    expect(view).not.toContain('dangerouslySetInnerHTML')
    expect(styles).toMatch(
      /\.exportFeedback\s*\{[^}]*overflow-wrap:\s*anywhere;/u,
    )
    expect(page).toContain('resolveAuthenticatedPageContext')
    expect(page).toContain("actor.workspaceRole !== 'viewer'")
    expect(layout).toContain('AuthenticatedAppLayout')
  })
})
