import { describe, expect, it } from 'vitest'

import { filterCommands, type CommandPaletteItem } from './command-model'

const commands: readonly CommandPaletteItem[] = [
  {
    id: 'library',
    label: 'Open Library',
    description: 'Browse playbooks',
    keywords: ['catalog'],
  },
  { id: 'settings', label: 'Open Settings' },
]

describe('command palette filtering', () => {
  it('matches labels, descriptions and keywords using every query term', () => {
    expect(filterCommands(commands, 'browse playbooks')).toHaveLength(1)
    expect(filterCommands(commands, 'catalog')[0]?.id).toBe('library')
    expect(filterCommands(commands, 'open missing')).toEqual([])
  })
})
