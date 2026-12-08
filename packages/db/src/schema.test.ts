import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { getTableName } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import * as schema from './schema'
import { trySetupAdvisoryLockQuery } from './setup-lock'

const expectedTables = [
  'audit_events',
  'auth_sessions',
  'collection_items',
  'collections',
  'composition_drafts',
  'evaluation_cases',
  'evaluation_results',
  'favorites',
  'generated_artifacts',
  'generated_runs',
  'instance_settings',
  'integration_secrets',
  'integrations',
  'invitations',
  'jobs',
  'password_reset_tokens',
  'playbook_package_files',
  'playbook_review_attestations',
  'playbook_versions',
  'playbooks',
  'repositories',
  'repository_findings',
  'repository_preferences',
  'repository_profile_revisions',
  'repository_snapshots',
  'run_feedback',
  'users',
  'workspace_memberships',
  'workspaces',
]

const migrationPath = fileURLToPath(
  new URL('../migrations/0000_jittery_wind_dancer.sql', import.meta.url),
)
const migration = readFileSync(migrationPath, 'utf8')
const repositoryInvariantMigration = readFileSync(
  fileURLToPath(new URL('../migrations/0002_wild_wraith.sql', import.meta.url)),
  'utf8',
)
const compositionInvariantMigration = readFileSync(
  fileURLToPath(
    new URL('../migrations/0003_polite_kronos.sql', import.meta.url),
  ),
  'utf8',
)
const giteaPersistenceMigration = readFileSync(
  fileURLToPath(
    new URL(
      '../migrations/0004_gitea_persistence_hardening.sql',
      import.meta.url,
    ),
  ),
  'utf8',
)
const playbookPackageFileMigration = readFileSync(
  fileURLToPath(
    new URL('../migrations/0005_luxuriant_changeling.sql', import.meta.url),
  ),
  'utf8',
)
const playbookPublicationMigration = readFileSync(
  fileURLToPath(
    new URL('../migrations/0006_worried_prodigy.sql', import.meta.url),
  ),
  'utf8',
)
const repositoryPreferenceMigration = readFileSync(
  fileURLToPath(
    new URL('../migrations/0008_third_menace.sql', import.meta.url),
  ),
  'utf8',
)

describe('database contract', () => {
  it('exports exactly the 29 governed tables', () => {
    const actualTables = Object.values(schema)
      .map((value) => {
        try {
          return getTableName(value)
        } catch {
          return undefined
        }
      })
      .filter((name) => name !== undefined)
      .sort()

    expect(actualTables).toEqual(expectedTables)
  })

  it('keeps the application-owned auth storage contract', () => {
    expect(Object.keys(schema.authSessions)).toEqual(
      expect.arrayContaining([
        'tokenHash',
        'idleExpiresAt',
        'absoluteExpiresAt',
        'revokedAt',
      ]),
    )
    expect(Object.keys(schema.users)).toContain('passwordHash')
    expect(Object.keys(schema.users)).toEqual(
      expect.arrayContaining(['emailVerified', 'image']),
    )
    const authCompatibilityMigration = readFileSync(
      fileURLToPath(
        new URL('../migrations/0001_daily_mystique.sql', import.meta.url),
      ),
      'utf8',
    )
    expect(authCompatibilityMigration).toContain(
      'ADD COLUMN "email_verified" boolean DEFAULT false NOT NULL',
    )
    expect(authCompatibilityMigration).toContain('ADD COLUMN "image" text')
  })

  it('creates every table and the corrected job idempotency indexes', () => {
    for (const table of expectedTables) {
      expect(
        `${migration}\n${playbookPackageFileMigration}\n${playbookPublicationMigration}\n${repositoryPreferenceMigration}`,
      ).toContain(`CREATE TABLE "${table}"`)
    }

    expect(migration).toContain('"jobs_workspace_type_idempotency_uq"')
    expect(migration).toContain('"workspace_id" is not null')
    expect(migration).toContain('"jobs_global_type_idempotency_uq"')
    expect(migration).toContain('"workspace_id" is null')
  })

  it('enforces package inventory integrity and published immutability', () => {
    expect(playbookPackageFileMigration).toContain(
      'playbook_package_files_version_path_uq',
    )
    expect(playbookPackageFileMigration).toContain(
      'playbook_package_files_size_check',
    )
    expect(playbookPackageFileMigration).toContain(
      'playbook_package_files_immutable_when_published',
    )
    expect(playbookPackageFileMigration).toContain(
      'UPDATE "playbook_versions" SET "draft_digest" = "content_digest"',
    )
    const triggerDrop = playbookPackageFileMigration.indexOf(
      'DROP TRIGGER "playbook_versions_published_immutable_trg"',
    )
    const backfill = playbookPackageFileMigration.indexOf(
      'UPDATE "playbook_versions" SET "draft_digest" = "content_digest"',
    )
    const triggerRestore = playbookPackageFileMigration.lastIndexOf(
      'CREATE TRIGGER playbook_versions_published_immutable_trg',
    )
    expect(triggerDrop).toBeGreaterThanOrEqual(0)
    expect(backfill).toBeGreaterThan(triggerDrop)
    expect(triggerRestore).toBeGreaterThan(backfill)
  })

  it('seeds setup state and installs transaction-scoped locking', () => {
    expect(migration).toContain('INSERT INTO "instance_settings"')
    expect(migration).toContain('devrunbook_try_setup_advisory_lock()')
    expect(migration).toContain('pg_try_advisory_xact_lock')
    expect(trySetupAdvisoryLockQuery.queryChunks.length).toBeGreaterThan(0)
  })

  it('protects every required immutable record class', () => {
    for (const trigger of [
      'playbook_versions_published_immutable_trg',
      'repository_profile_revisions_immutable_trg',
      'repository_snapshots_complete_immutable_trg',
      'generated_runs_immutable_trg',
      'evaluation_results_immutable_trg',
      'audit_events_append_only_trg',
    ]) {
      expect(migration).toContain(`CREATE TRIGGER ${trigger}`)
    }
    expect(playbookPublicationMigration).toContain(
      'CREATE TRIGGER playbook_review_attestations_immutable_trg',
    )
  })

  it('indexes workspace repository lists and constrains profile revision identity', () => {
    const repositoryConfig = getTableConfig(schema.repositories)
    const revisionConfig = getTableConfig(schema.repositoryProfileRevisions)

    expect(repositoryConfig.indexes.map((item) => item.config.name)).toContain(
      'repositories_workspace_updated_idx',
    )
    expect(revisionConfig.checks.map((item) => item.name)).toEqual(
      expect.arrayContaining([
        'repository_profile_revisions_revision_positive_check',
        'repository_profile_revisions_content_digest_check',
      ]),
    )
    expect(repositoryInvariantMigration).toContain(
      'CREATE INDEX "repositories_workspace_updated_idx" ON "repositories" USING btree ("workspace_id","archived","updated_at" DESC NULLS LAST,"id")',
    )
    expect(repositoryInvariantMigration).toContain(
      'CHECK ("repository_profile_revisions"."revision_number" > 0)',
    )
    expect(repositoryInvariantMigration).toContain(
      `CHECK ("repository_profile_revisions"."content_digest" ~ '^[0-9a-f]{64}$')`,
    )
    expect(repositoryInvariantMigration).not.toMatch(
      /\b(?:DROP|UPDATE|DELETE)\b/u,
    )
  })

  it('adds monotonic draft concurrency and conservative digest constraints', () => {
    const draftConfig = getTableConfig(schema.compositionDrafts)
    const runConfig = getTableConfig(schema.generatedRuns)

    expect(Object.keys(schema.compositionDrafts)).toEqual(
      expect.arrayContaining([
        'revision',
        'policyOverrideJson',
        'outputFormat',
      ]),
    )
    expect(draftConfig.checks.map((item) => item.name)).toEqual(
      expect.arrayContaining([
        'composition_drafts_revision_positive_check',
        'composition_drafts_last_render_digest_check',
        'composition_drafts_output_format_check',
      ]),
    )
    expect(runConfig.checks.map((item) => item.name)).toEqual(
      expect.arrayContaining([
        'generated_runs_render_digest_check',
        'generated_runs_idempotency_key_check',
      ]),
    )
    expect(compositionInvariantMigration).toContain(
      'ADD COLUMN "revision" integer DEFAULT 1 NOT NULL',
    )
    expect(compositionInvariantMigration).toContain(
      '"generated_runs_render_digest_check"',
    )
    expect(schema.generatedRuns.idempotencyKey.notNull).toBe(true)
    expect(compositionInvariantMigration).toContain(
      'ALTER COLUMN "idempotency_key" SET NOT NULL',
    )
    expect(compositionInvariantMigration).not.toMatch(
      /\b(?:DROP|UPDATE|DELETE)\b/u,
    )
  })

  it('hardens encrypted Gitea envelopes and complete snapshots additively', () => {
    const integrationConfig = getTableConfig(schema.integrations)
    const secretConfig = getTableConfig(schema.integrationSecrets)
    const snapshotConfig = getTableConfig(schema.repositorySnapshots)

    expect(integrationConfig.indexes.map((item) => item.config.name)).toContain(
      'integrations_workspace_status_idx',
    )
    expect(secretConfig.checks.map((item) => item.name)).toEqual(
      expect.arrayContaining([
        'integration_secrets_envelope_version_check',
        'integration_secrets_nonce_length_check',
        'integration_secrets_auth_tag_length_check',
      ]),
    )
    expect(snapshotConfig.checks.map((item) => item.name)).toContain(
      'repository_snapshots_complete_integrity_check',
    )
    expect(snapshotConfig.indexes.map((item) => item.config.name)).toEqual(
      expect.arrayContaining([
        'repository_snapshots_sync_job_uq',
        'repository_snapshots_integration_state_idx',
      ]),
    )
    expect(giteaPersistenceMigration).toContain(
      'integration_secrets_nonce_length_check',
    )
    expect(giteaPersistenceMigration).toContain(
      'repository_snapshots_complete_integrity_check',
    )
    expect(giteaPersistenceMigration).not.toMatch(/\b(?:DROP|UPDATE|DELETE)\b/u)
  })
})
