import { describe, expect, it } from 'vitest'

import {
  evaluateMigrationPreflight,
  type MigrationPreflightSnapshot,
} from './migration-preflight'

const safe: MigrationPreflightSnapshot = {
  appliedMigrationCount: 9,
  migrationTableExists: true,
  migrationHashesMatch: true,
  databaseMajorVersion: 17,
  legacyNullRunIdempotencyKeys: 0,
  invalidIntegrationSecretEnvelopes: 0,
  publishedDraftDigestMismatches: 0,
  invalidEvaluationDigestBindings: 0,
  publishedImmutabilityTriggerPresent: true,
}

describe('migration preflight evaluation', () => {
  it('accepts the exact supported schema', () => {
    expect(evaluateMigrationPreflight(safe)).toEqual([])
  })

  it('reports a fresh database without treating it as corrupt', () => {
    expect(
      evaluateMigrationPreflight({
        ...safe,
        migrationTableExists: false,
        appliedMigrationCount: 0,
        publishedImmutabilityTriggerPresent: false,
      }),
    ).toEqual([
      expect.objectContaining({
        severity: 'information',
        code: 'fresh-database',
      }),
    ])
  })

  it('blocks divergent history and every documented legacy hazard', () => {
    const findings = evaluateMigrationPreflight({
      ...safe,
      migrationHashesMatch: false,
      legacyNullRunIdempotencyKeys: 2,
      invalidIntegrationSecretEnvelopes: 3,
      publishedDraftDigestMismatches: 4,
      invalidEvaluationDigestBindings: 5,
      publishedImmutabilityTriggerPresent: false,
    })
    expect(
      findings.filter(({ severity }) => severity === 'blocker'),
    ).toHaveLength(6)
  })
})
