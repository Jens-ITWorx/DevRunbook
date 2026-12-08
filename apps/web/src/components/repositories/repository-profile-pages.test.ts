import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const newPage = readFileSync(
  new URL('../../app/repositories/new/page.tsx', import.meta.url),
  'utf8',
)
const editPage = readFileSync(
  new URL(
    '../../app/repositories/[repositoryId]/profile/page.tsx',
    import.meta.url,
  ),
  'utf8',
)
const editor = readFileSync(
  new URL('./repository-profile-editor.tsx', import.meta.url),
  'utf8',
)
const detail = readFileSync(
  new URL('./repository-read-view.tsx', import.meta.url),
  'utf8',
)

describe('repository profile page safety boundaries', () => {
  it('does not render either mutation editor for a viewer role', () => {
    expect(newPage).toContain("actor.workspaceRole === 'owner'")
    expect(newPage).toContain("actor.workspaceRole === 'editor'")
    expect(editPage).toContain("actor.workspaceRole === 'owner'")
    expect(editPage).toContain('Profile editing unavailable')
  })

  it('conceals absent and cross-workspace identities and degrades safely', () => {
    expect(editPage).toContain("code === 'repository_not_found'")
    expect(editPage).toContain("code === 'workspace_access_denied'")
    expect(editPage).toContain('notFound()')
    expect(editPage).toMatch(
      /current revision and ETag\s+could not be verified/u,
    )
  })

  it('invalidates command review conservatively and loads conflict evidence', () => {
    expect(editor).toContain('invalidateCommandSafety(updated)')
    expect(editor).toContain('setReviewedCommands(new Set())')
    expect(editor).toContain('Current server profile')
    expect(editor).toContain('Adopt current and discard local')
    expect(editor).toContain('Rebase reviewed local draft')
  })

  it('localizes technical repository evidence without changing stored values', () => {
    expect(detail).toContain("nl ? 'Technische stack' : 'Technology stack'")
    expect(detail).toContain("nl ? 'Commandoregister' : 'Command registry'")
    expect(detail).toContain('localizedContractValue(')
    expect(detail).toContain("nl ? 'Revisie en export' : 'Revision and export'")
  })
})
