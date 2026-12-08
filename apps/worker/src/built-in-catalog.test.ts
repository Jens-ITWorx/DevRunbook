import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import type { BuiltInPlaybookImportRecord } from '@devrunbook/application'

import {
  resolveBuiltInCatalogPaths,
  synchronizeBuiltInCatalog,
} from './built-in-catalog'

function records(): BuiltInPlaybookImportRecord[] {
  return Array.from({ length: 28 }, (_, index) => ({
    logicalId: `id-${index}`,
    slug: `slug-${index}`,
    namespace: 'builtin',
    sourceType: 'built_in',
    semanticVersion: '1.0.0',
    lifecycle: 'reviewed',
    packageApiVersion: 'devrunbook.io/v1alpha1',
    title: `Title ${index}`,
    summary: 'Summary',
    category: 'testing',
    riskTier: 'low',
    packageJson: {},
    templateText: 'Prompt\n',
    contentDigest: index.toString(16).padStart(64, '0'),
    searchProjection: { searchText: `Title ${index}` },
  }))
}

describe('worker built-in catalog synchronization', () => {
  it('supports the repository layout used by the development container', () => {
    const repositoryCatalog = path.resolve(
      '/app/content',
      '../catalog/seed-catalog.yaml',
    )

    expect(
      resolveBuiltInCatalogPaths(
        '/app/content',
        (candidate) => candidate === repositoryCatalog,
      ),
    ).toEqual({
      packageRoot: path.resolve('/app/content', 'playbooks'),
      seedCatalogPath: repositoryCatalog,
    })
  })

  it('validates, persists and safely logs counts before polling can begin', async () => {
    const logger = { info: vi.fn() }
    const store = {
      importBuiltIns: vi.fn().mockResolvedValue({
        total: 28,
        insertedPlaybooks: 0,
        insertedVersions: 0,
        unchangedVersions: 28,
      }),
    }

    await expect(
      synchronizeBuiltInCatalog({
        logger,
        contentRoot: '/canonical-content',
        load: async (contentRoot, seedCatalogPath) => {
          expect(contentRoot).toBe(
            path.resolve('/canonical-content', 'playbooks'),
          )
          expect(seedCatalogPath).toBe(
            path.resolve('/canonical-content', 'catalog/seed-catalog.yaml'),
          )
          return records()
        },
        store,
      }),
    ).resolves.toMatchObject({ total: 28, unchangedVersions: 28 })
    expect(store.importBuiltIns).toHaveBeenCalledOnce()
    expect(logger.info).toHaveBeenCalledWith(
      {
        total: 28,
        insertedPlaybooks: 0,
        insertedVersions: 0,
        unchangedVersions: 28,
      },
      'built-in catalog synchronized',
    )
  })

  it('does not persist an incomplete canonical load', async () => {
    const store = { importBuiltIns: vi.fn() }

    await expect(
      synchronizeBuiltInCatalog({
        logger: { info: vi.fn() },
        load: async () => records().slice(0, 27),
        store,
      }),
    ).rejects.toMatchObject({ code: 'catalog_import_incomplete' })
    expect(store.importBuiltIns).not.toHaveBeenCalled()
  })
})
