import type {
  FirstRunStore,
  FirstRunTransaction,
} from '@devrunbook/application'
import { completeFirstRun } from '@devrunbook/application'
import { describe, expect, it, vi } from 'vitest'

import {
  DrizzleFirstRunStore,
  type FirstRunTransactionRunner,
  type PrevalidatedImportedPlaybookRecord,
} from './first-run-store'

function records(): PrevalidatedImportedPlaybookRecord[] {
  return Array.from({ length: 28 }, (_, index) => ({
    logicalId: `builtin.${index}`,
    slug: `builtin-${index}`,
    namespace: 'builtin',
    sourceType: 'built_in',
    semanticVersion: '1.0.0',
    lifecycle: 'reviewed',
    packageApiVersion: 'devrunbook.io/v1alpha1',
    title: `Built-in ${index}`,
    summary: 'Validated package',
    category: 'foundation',
    riskTier: 'low',
    packageJson: {},
    templateText: '# Task\n',
    contentDigest: index.toString(16).padStart(64, '0'),
    searchProjection: { searchText: `Built-in ${index}` },
  }))
}

class CapturingRunner implements FirstRunTransactionRunner {
  received: readonly PrevalidatedImportedPlaybookRecord[] = []
  readonly transaction: FirstRunTransaction = {
    isSetupComplete: vi.fn(async () => false),
    createOwner: vi.fn(async () => ({ id: 'owner-1' })),
    createPersonalWorkspace: vi.fn(async () => ({ id: 'workspace-1' })),
    addOwnerMembership: vi.fn(async () => undefined),
    importBuiltInPlaybooks: vi.fn(async () => ({ imported: 28 })),
    completeSetup: vi.fn(async () => undefined),
    appendAuditEvent: vi.fn(async () => undefined),
  }

  async run<T>(
    imported: readonly PrevalidatedImportedPlaybookRecord[],
    work: (transaction: FirstRunTransaction) => Promise<T>,
  ): Promise<T> {
    this.received = imported
    return work(this.transaction)
  }
}

describe('DrizzleFirstRunStore', () => {
  it('passes exactly 28 prevalidated records into one transaction runner', async () => {
    const runner = new CapturingRunner()
    const store: FirstRunStore = new DrizzleFirstRunStore(records(), runner)

    const result = await completeFirstRun(store, {
      instanceName: 'DevRunbook',
      publicBaseUrl: 'https://runbook.example.test',
      owner: {
        email: 'owner@example.test',
        displayName: 'Owner',
        passwordHash: 'better-auth-password-hash',
      },
      configuration: { instanceName: 'DevRunbook' },
      configurationDigest: 'b'.repeat(64),
    })

    expect(runner.received).toHaveLength(28)
    expect(result).toEqual({
      ownerId: 'owner-1',
      workspaceId: 'workspace-1',
      importedPlaybooks: 28,
    })
    expect(runner.transaction.completeSetup).toHaveBeenCalledTimes(1)
    expect(runner.transaction.appendAuditEvent).toHaveBeenCalledTimes(1)
  })
})
