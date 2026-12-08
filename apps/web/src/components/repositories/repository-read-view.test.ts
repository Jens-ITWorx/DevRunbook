import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const source = readFileSync(
  new URL('./repository-read-view.tsx', import.meta.url),
  'utf8',
)

describe('repository read view contract', () => {
  it('keeps list filters and stable cursor pagination URL-backed', () => {
    expect(source).toContain("lastValue(parameters, 'source')")
    expect(source).toContain("lastValue(parameters, 'q')")
    expect(source).toContain("lastValue(parameters, 'archived')")
    expect(source).toContain("lastValue(parameters, 'cursor')")
    expect(source).toContain("parameters.set('source', state.source)")
    expect(source).toContain("parameters.set('q', state.q)")
    expect(source).toContain("parameters.set('cursor', cursor)")
    expect(source).toContain('model.page.nextCursor')
    expect(source).toContain("sourceValue !== 'all'")
    expect(source).toContain("archivedValue !== 'all'")
  })

  it('renders actionable empty and explicit degraded states', () => {
    expect(source).toContain('Add reusable project context.')
    expect(source).toContain('No projects match these filters.')
    expect(source).toContain('Project service unavailable')
    expect(source).toContain('No commands were run')
    expect(source).toContain('model.canWrite')
    expect(source).toContain('Read-only access')
  })

  it('keeps route identifiers encoded and imported command text inert', () => {
    expect(source).toContain(
      '`/repositories/${encodeURIComponent(repositoryId)}`',
    )
    expect(source).toContain(
      'Commands are stored as inert prompt context. DevRunbook does not',
    )
    expect(source).toContain('<code>{command.command}</code>')
    expect(source).not.toContain('dangerouslySetInnerHTML')
  })

  it('surfaces immutable evidence, constraints and export actions', () => {
    for (const label of [
      'Protected paths',
      'Excluded paths',
      'Generated paths',
      'Source facts and manual overrides',
      'Content digest',
      'Export YAML',
      'Export JSON',
    ]) {
      expect(source).toContain(label)
    }
  })

  it('surfaces friendly freshness, exact evidence time and refresh actions', () => {
    expect(source).toContain('Fresh today')
    expect(source).toContain('May be stale')
    expect(source).toContain('Waiting for first refresh')
    expect(source).toContain('title={repository.lastSnapshotAt}')
    expect(source).toContain('<RepositoryRefreshButton />')
    expect(source).toContain(
      '<RepositoryRefreshButton repositoryId={repository.id} />',
    )
  })
})
