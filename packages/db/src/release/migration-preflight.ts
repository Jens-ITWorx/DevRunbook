export const EXPECTED_MIGRATION_COUNT = 9

export interface MigrationPreflightSnapshot {
  readonly appliedMigrationCount: number
  readonly migrationTableExists: boolean
  readonly migrationHashesMatch: boolean
  readonly databaseMajorVersion: number
  readonly legacyNullRunIdempotencyKeys: number
  readonly invalidIntegrationSecretEnvelopes: number
  readonly publishedDraftDigestMismatches: number
  readonly invalidEvaluationDigestBindings: number
  readonly publishedImmutabilityTriggerPresent: boolean
}

export interface MigrationPreflightFinding {
  readonly severity: 'blocker' | 'warning' | 'information'
  readonly code: string
  readonly detail: string
}

export function evaluateMigrationPreflight(
  snapshot: MigrationPreflightSnapshot,
): readonly MigrationPreflightFinding[] {
  const findings: MigrationPreflightFinding[] = []
  if (snapshot.appliedMigrationCount > EXPECTED_MIGRATION_COUNT) {
    findings.push({
      severity: 'blocker',
      code: 'schema-newer-than-application',
      detail: `Database has ${snapshot.appliedMigrationCount} migrations; this release knows ${EXPECTED_MIGRATION_COUNT}.`,
    })
  } else if (!snapshot.migrationHashesMatch) {
    findings.push({
      severity: 'blocker',
      code: 'migration-history-diverged',
      detail:
        'Applied migration hashes are not an exact prefix of this release.',
    })
  }
  if (snapshot.databaseMajorVersion !== 17) {
    findings.push({
      severity: 'warning',
      code: 'postgres-version-not-release-baseline',
      detail: `PostgreSQL ${snapshot.databaseMajorVersion} differs from the supported release baseline 17.`,
    })
  }
  if (snapshot.legacyNullRunIdempotencyKeys > 0) {
    findings.push({
      severity: 'blocker',
      code: 'migration-0003-null-idempotency-keys',
      detail: `${snapshot.legacyNullRunIdempotencyKeys} generated runs have a null idempotency key.`,
    })
  }
  if (snapshot.invalidIntegrationSecretEnvelopes > 0) {
    findings.push({
      severity: 'blocker',
      code: 'migration-0004-invalid-secret-envelope',
      detail: `${snapshot.invalidIntegrationSecretEnvelopes} integration secret envelopes violate migration 0004 constraints.`,
    })
  }
  if (snapshot.publishedDraftDigestMismatches > 0) {
    findings.push({
      severity: 'blocker',
      code: 'migration-0005-draft-digest-mismatch',
      detail: `${snapshot.publishedDraftDigestMismatches} published versions have a draft/content digest mismatch.`,
    })
  }
  if (snapshot.invalidEvaluationDigestBindings > 0) {
    findings.push({
      severity: 'blocker',
      code: 'migration-0006-invalid-evaluation-digest',
      detail: `${snapshot.invalidEvaluationDigestBindings} evaluation bindings contain a malformed digest.`,
    })
  }
  if (
    snapshot.appliedMigrationCount > 0 &&
    !snapshot.publishedImmutabilityTriggerPresent
  ) {
    findings.push({
      severity: 'blocker',
      code: 'published-immutability-trigger-missing',
      detail: 'The published playbook immutability trigger is missing.',
    })
  }
  if (!snapshot.migrationTableExists) {
    findings.push({
      severity: 'information',
      code: 'fresh-database',
      detail: 'No migration table exists; all nine migrations are pending.',
    })
  } else if (snapshot.appliedMigrationCount < EXPECTED_MIGRATION_COUNT) {
    findings.push({
      severity: 'information',
      code: 'migrations-pending',
      detail: `${EXPECTED_MIGRATION_COUNT - snapshot.appliedMigrationCount} migrations are pending.`,
    })
  }
  return findings
}
