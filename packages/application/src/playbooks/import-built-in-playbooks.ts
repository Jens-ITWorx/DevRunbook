import { DomainError } from '@devrunbook/domain'

export const requiredBuiltInPlaybookCount = 28

export interface BuiltInPlaybookImportRecord {
  readonly logicalId: string
  readonly slug: string
  readonly namespace: 'builtin'
  readonly sourceType: 'built_in'
  readonly semanticVersion: string
  readonly lifecycle: string
  readonly packageApiVersion: string
  readonly title: string
  readonly summary: string
  readonly category: string
  readonly riskTier: string
  readonly packageJson: unknown
  readonly templateText: string
  readonly contentDigest: string
  readonly searchProjection: { readonly searchText: string }
}

export interface BuiltInPlaybookImportResult {
  readonly total: number
  readonly insertedPlaybooks: number
  readonly insertedVersions: number
  readonly unchangedVersions: number
}

export interface BuiltInPlaybookImportStore {
  importBuiltIns(
    records: readonly BuiltInPlaybookImportRecord[],
  ): Promise<BuiltInPlaybookImportResult>
}

/**
 * Synchronize the canonical built-in catalog without interpreting or executing
 * any package content. Structural and semantic validation remains the content
 * loader's responsibility before records reach this boundary.
 */
export async function importBuiltInPlaybooks(
  store: BuiltInPlaybookImportStore,
  records: readonly BuiltInPlaybookImportRecord[],
): Promise<BuiltInPlaybookImportResult> {
  if (records.length !== requiredBuiltInPlaybookCount) {
    throw new DomainError(
      'catalog_import_incomplete',
      `Built-in import requires ${requiredBuiltInPlaybookCount} playbooks; received ${records.length}`,
    )
  }

  const result = await store.importBuiltIns(records)
  if (
    result.total !== requiredBuiltInPlaybookCount ||
    result.insertedVersions + result.unchangedVersions !== result.total
  ) {
    throw new DomainError(
      'catalog_import_incomplete',
      'Built-in persistence returned an incomplete import result',
    )
  }
  return result
}
