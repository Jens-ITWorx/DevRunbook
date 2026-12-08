import type {
  BuiltInPlaybookImportRecord,
  BuiltInPlaybookImportResult,
  BuiltInPlaybookImportStore,
} from '@devrunbook/application'
import { requiredBuiltInPlaybookCount } from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import { and, eq, sql } from 'drizzle-orm'

import { getDatabase } from '../index'
import { playbooks, playbookVersions } from '../schema'

type Database = ReturnType<typeof getDatabase>
export type BuiltInImportTransaction = Parameters<
  Parameters<Database['transaction']>[0]
>[0]

export async function acquireBuiltInImportLock(
  transaction: BuiltInImportTransaction,
): Promise<void> {
  await transaction.execute(sql`
    select pg_advisory_xact_lock(
      hashtextextended('devrunbook:built-in-playbooks', 0)
    )
  `)
}

export async function persistBuiltInPlaybooks(
  transaction: BuiltInImportTransaction,
  records: readonly BuiltInPlaybookImportRecord[],
  now: () => Date = () => new Date(),
): Promise<BuiltInPlaybookImportResult> {
  if (records.length !== requiredBuiltInPlaybookCount) {
    throw new DomainError(
      'catalog_import_incomplete',
      `Built-in import requires ${requiredBuiltInPlaybookCount} playbooks; received ${records.length}`,
    )
  }
  let insertedPlaybooks = 0
  let insertedVersions = 0

  for (const record of records) {
    const [insertedPlaybook] = await transaction
      .insert(playbooks)
      .values({
        workspaceId: null,
        logicalId: record.logicalId,
        slug: record.slug,
        namespace: record.namespace,
        sourceType: record.sourceType,
      })
      .onConflictDoNothing({
        target: [playbooks.namespace, playbooks.logicalId],
      })
      .returning({ id: playbooks.id, slug: playbooks.slug })

    if (insertedPlaybook) insertedPlaybooks += 1
    const existingPlaybook = insertedPlaybook
      ? undefined
      : (
          await transaction
            .select({ id: playbooks.id, slug: playbooks.slug })
            .from(playbooks)
            .where(
              and(
                eq(playbooks.namespace, record.namespace),
                eq(playbooks.logicalId, record.logicalId),
              ),
            )
            .limit(1)
        )[0]
    const playbook = insertedPlaybook ?? existingPlaybook
    if (!playbook || playbook.slug !== record.slug) {
      throw new DomainError(
        'playbook_identity_conflict',
        `Built-in playbook identity conflicts with ${record.logicalId}`,
      )
    }

    const [insertedVersion] = await transaction
      .insert(playbookVersions)
      .values({
        playbookId: playbook.id,
        semanticVersion: record.semanticVersion,
        lifecycle: record.lifecycle,
        packageApiVersion: record.packageApiVersion,
        title: record.title,
        summary: record.summary,
        category: record.category,
        riskTier: record.riskTier,
        packageJson: record.packageJson,
        templateText: record.templateText,
        contentDigest: record.contentDigest,
        searchDocument: sql`to_tsvector('simple', ${record.searchProjection.searchText})`,
        publishedAt: now(),
        createdBy: null,
      })
      .onConflictDoNothing({
        target: [playbookVersions.playbookId, playbookVersions.semanticVersion],
      })
      .returning({ contentDigest: playbookVersions.contentDigest })

    if (insertedVersion) insertedVersions += 1
    const existingVersion = insertedVersion
      ? undefined
      : (
          await transaction
            .select({ contentDigest: playbookVersions.contentDigest })
            .from(playbookVersions)
            .where(
              and(
                eq(playbookVersions.playbookId, playbook.id),
                eq(playbookVersions.semanticVersion, record.semanticVersion),
              ),
            )
            .limit(1)
        )[0]
    if (
      (insertedVersion ?? existingVersion)?.contentDigest !==
      record.contentDigest
    ) {
      throw new DomainError(
        'playbook_version_conflict',
        `Published playbook ${record.slug}@${record.semanticVersion} has different content`,
      )
    }
  }

  return {
    total: records.length,
    insertedPlaybooks,
    insertedVersions,
    unchangedVersions: records.length - insertedVersions,
  }
}

export class DrizzleBuiltInPlaybookImporter implements BuiltInPlaybookImportStore {
  constructor(
    private readonly database: Database = getDatabase(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  importBuiltIns(
    records: readonly BuiltInPlaybookImportRecord[],
  ): Promise<BuiltInPlaybookImportResult> {
    return this.database.transaction(async (transaction) => {
      await acquireBuiltInImportLock(transaction)
      return persistBuiltInPlaybooks(transaction, records, this.now)
    })
  }
}
