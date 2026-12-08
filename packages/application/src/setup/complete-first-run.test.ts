import { describe, expect, it, vi } from 'vitest'
import {
  completeFirstRun,
  type FirstRunStore,
  type FirstRunTransaction,
} from './complete-first-run'

function fixture(imported = 28) {
  const transaction: FirstRunTransaction = {
    isSetupComplete: vi.fn().mockResolvedValue(false),
    createOwner: vi.fn().mockResolvedValue({ id: 'owner-1' }),
    createPersonalWorkspace: vi.fn().mockResolvedValue({ id: 'workspace-1' }),
    addOwnerMembership: vi.fn().mockResolvedValue(undefined),
    importBuiltInPlaybooks: vi.fn().mockResolvedValue({ imported }),
    completeSetup: vi.fn().mockResolvedValue(undefined),
    appendAuditEvent: vi.fn().mockResolvedValue(undefined),
  }
  const store: FirstRunStore = {
    withSetupLock: (work) => work(transaction),
  }
  return { store, transaction }
}

const request = {
  instanceName: 'DevRunbook',
  publicBaseUrl: 'http://localhost:3000',
  owner: {
    email: 'owner@example.test',
    displayName: 'Owner',
    passwordHash: '[redacted-hash]',
  },
  configuration: {},
  configurationDigest: 'a'.repeat(64),
}

describe('completeFirstRun', () => {
  it('completes identity, workspace, catalog and audit inside the setup lock', async () => {
    const { store, transaction } = fixture()
    await expect(completeFirstRun(store, request)).resolves.toEqual({
      ownerId: 'owner-1',
      workspaceId: 'workspace-1',
      importedPlaybooks: 28,
    })
    expect(transaction.completeSetup).toHaveBeenCalledOnce()
    expect(transaction.appendAuditEvent).toHaveBeenCalledOnce()
  })

  it('fails closed when the complete built-in catalog cannot import', async () => {
    const { store, transaction } = fixture(27)
    await expect(completeFirstRun(store, request)).rejects.toMatchObject({
      code: 'catalog_import_incomplete',
    })
    expect(transaction.completeSetup).not.toHaveBeenCalled()
  })
})
