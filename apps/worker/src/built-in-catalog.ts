import { existsSync } from 'node:fs'
import path from 'node:path'

import {
  importBuiltInPlaybooks,
  type BuiltInPlaybookImportRecord,
  type BuiltInPlaybookImportResult,
  type BuiltInPlaybookImportStore,
} from '@devrunbook/application'
import { loadBuiltInPlaybookRecords } from '@devrunbook/content'
import { DrizzleBuiltInPlaybookImporter } from '@devrunbook/db'

interface SafeCatalogLogger {
  info(bindings: Record<string, number>, message: string): void
}

export interface SynchronizeBuiltInCatalogOptions {
  readonly logger: SafeCatalogLogger
  readonly contentRoot?: string
  readonly load?: (
    contentRoot?: string,
    seedCatalogPath?: string,
  ) => Promise<readonly BuiltInPlaybookImportRecord[]>
  readonly store?: BuiltInPlaybookImportStore
}

export function resolveBuiltInCatalogPaths(
  contentRoot: string,
  pathExists: (candidate: string) => boolean = existsSync,
): { packageRoot: string; seedCatalogPath: string } {
  const packageRoot = path.resolve(contentRoot, 'playbooks')
  const seedCatalogCandidates = [
    path.resolve(contentRoot, 'catalog/seed-catalog.yaml'),
    path.resolve(contentRoot, '../catalog/seed-catalog.yaml'),
  ]
  return {
    packageRoot,
    seedCatalogPath:
      seedCatalogCandidates.find((candidate) => pathExists(candidate)) ??
      seedCatalogCandidates[0]!,
  }
}

export async function synchronizeBuiltInCatalog(
  options: SynchronizeBuiltInCatalogOptions,
): Promise<BuiltInPlaybookImportResult> {
  const paths = options.contentRoot
    ? resolveBuiltInCatalogPaths(options.contentRoot)
    : undefined
  const records = await (options.load ?? loadBuiltInPlaybookRecords)(
    paths?.packageRoot,
    paths?.seedCatalogPath,
  )
  const result = await importBuiltInPlaybooks(
    options.store ?? new DrizzleBuiltInPlaybookImporter(),
    records,
  )
  options.logger.info(
    {
      total: result.total,
      insertedPlaybooks: result.insertedPlaybooks,
      insertedVersions: result.insertedVersions,
      unchangedVersions: result.unchangedVersions,
    },
    'built-in catalog synchronized',
  )
  return result
}
