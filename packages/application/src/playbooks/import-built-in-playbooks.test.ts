import { describe, expect, it, vi } from 'vitest'

import {
  importBuiltInPlaybooks,
  type BuiltInPlaybookImportRecord,
  type BuiltInPlaybookImportStore,
} from './import-built-in-playbooks'

function records(count = 28): BuiltInPlaybookImportRecord[] {
  return Array.from({ length: count }, (_, index) => ({
    logicalId: `playbook-${index}`,
    slug: `playbook-${index}`,
    namespace: 'builtin',
    sourceType: 'built_in',
    semanticVersion: '1.0.0',
    lifecycle: 'reviewed',
    packageApiVersion: 'devrunbook.io/v1alpha1',
    title: `Playbook ${index}`,
    summary: 'Summary',
    category: 'testing',
    riskTier: 'low',
    packageJson: {},
    templateText: 'Prompt\n',
    contentDigest: index.toString(16).padStart(64, '0'),
    searchProjection: { searchText: `Playbook ${index}` },
  }))
}

describe('built-in playbook import', () => {
  it('requires the complete canonical catalog before persistence', async () => {
    const store: BuiltInPlaybookImportStore = {
      importBuiltIns: vi.fn(),
    }

    await expect(
      importBuiltInPlaybooks(store, records(27)),
    ).rejects.toMatchObject({ code: 'catalog_import_incomplete' })
    expect(store.importBuiltIns).not.toHaveBeenCalled()
  })

  it('returns safe inserted and unchanged counts', async () => {
    const store: BuiltInPlaybookImportStore = {
      importBuiltIns: vi.fn().mockResolvedValue({
        total: 28,
        insertedPlaybooks: 0,
        insertedVersions: 2,
        unchangedVersions: 26,
      }),
    }

    await expect(importBuiltInPlaybooks(store, records())).resolves.toEqual({
      total: 28,
      insertedPlaybooks: 0,
      insertedVersions: 2,
      unchangedVersions: 26,
    })
  })

  it('rejects an inconsistent persistence result', async () => {
    const store: BuiltInPlaybookImportStore = {
      importBuiltIns: vi.fn().mockResolvedValue({
        total: 28,
        insertedPlaybooks: 0,
        insertedVersions: 1,
        unchangedVersions: 26,
      }),
    }

    await expect(
      importBuiltInPlaybooks(store, records()),
    ).rejects.toMatchObject({ code: 'catalog_import_incomplete' })
  })
})
