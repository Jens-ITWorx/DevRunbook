import type {
  CompositionDraft,
  CreateCompositionDraftStoreRequest,
} from '@devrunbook/application'
import { describe, expect, it, vi } from 'vitest'

import {
  DrizzleCompositionDraftStore,
  type CompositionDraftTransaction,
  type CompositionDraftTransactionRunner,
} from './composition-draft-store'

const workspaceId = '00000000-0000-4000-8000-000000000001'

function draft(overrides: Partial<CompositionDraft> = {}): CompositionDraft {
  return {
    id: '00000000-0000-4000-8000-000000000002',
    workspaceId,
    playbookVersionId: '00000000-0000-4000-8000-000000000003',
    repositoryProfileRevisionId: null,
    inputs: { request: 'Bounded work' },
    scopeOverrides: {},
    policyOverrides: {},
    autonomyLevel: 'verify',
    workMode: 'execute',
    outputFormat: 'prompt',
    lastRenderDigest: null,
    revision: 1,
    createdBy: '00000000-0000-4000-8000-000000000004',
    createdAt: '2026-07-27T12:00:00.000Z',
    updatedAt: '2026-07-27T12:00:00.000Z',
    ...overrides,
  }
}

const createRequest: CreateCompositionDraftStoreRequest = {
  workspaceId,
  createdBy: '00000000-0000-4000-8000-000000000004',
  playbookVersionId: '00000000-0000-4000-8000-000000000003',
  repositoryProfileRevisionId: null,
  inputs: { request: 'Bounded work' },
  scopeOverrides: {},
  policyOverrides: {},
  autonomyLevel: 'verify',
  workMode: 'execute',
  outputFormat: 'prompt',
  lastRenderDigest: null,
}

function runner(overrides: Partial<CompositionDraftTransaction> = {}) {
  const transaction: CompositionDraftTransaction = {
    referencesAreAccessible: vi.fn(async () => true),
    insert: vi.fn(async () => draft()),
    lockByIdForWorkspace: vi.fn(async () => draft()),
    update: vi.fn(async (current) =>
      draft({
        ...current,
        revision: current.revision + 1,
        updatedAt: '2026-07-27T12:01:00.000Z',
      }),
    ),
    ...overrides,
  }
  const transactionRunner: CompositionDraftTransactionRunner = {
    run: async (work) => work(transaction),
  }
  return { transaction, transactionRunner }
}

describe('DrizzleCompositionDraftStore', () => {
  it('checks immutable reference visibility before atomic creation', async () => {
    const target = runner()
    const store = new DrizzleCompositionDraftStore(
      {} as never,
      target.transactionRunner,
    )

    await expect(store.create(createRequest)).resolves.toEqual(draft())
    expect(target.transaction.referencesAreAccessible).toHaveBeenCalledWith(
      workspaceId,
      createRequest.playbookVersionId,
      null,
    )
    expect(target.transaction.insert).toHaveBeenCalledWith(createRequest)
  })

  it('conceals an inaccessible playbook or profile and does not insert', async () => {
    const target = runner({
      referencesAreAccessible: vi.fn(async () => false),
    })
    const store = new DrizzleCompositionDraftStore(
      {} as never,
      target.transactionRunner,
    )

    await expect(store.create(createRequest)).resolves.toBeNull()
    expect(target.transaction.insert).not.toHaveBeenCalled()
  })

  it('increments one revision for a changed patch', async () => {
    const target = runner()
    const store = new DrizzleCompositionDraftStore(
      {} as never,
      target.transactionRunner,
      () => new Date('2026-07-27T12:01:00.000Z'),
    )
    const result = await store.patchWithRevision({
      workspaceId,
      draftId: draft().id,
      expectedRevision: 1,
      outputFormat: 'markdown',
    })

    expect(result).toMatchObject({ changed: true, draft: { revision: 2 } })
    expect(target.transaction.update).toHaveBeenCalledOnce()
  })

  it('suppresses semantic no-ops without changing revision or timestamp', async () => {
    const target = runner()
    const store = new DrizzleCompositionDraftStore(
      {} as never,
      target.transactionRunner,
    )
    const result = await store.patchWithRevision({
      workspaceId,
      draftId: draft().id,
      expectedRevision: 1,
      outputFormat: 'prompt',
      inputs: { request: 'Bounded work' },
    })

    expect(result).toEqual({ draft: draft(), changed: false })
    expect(target.transaction.update).not.toHaveBeenCalled()
  })

  it('returns a recoverable conflict before applying stale input', async () => {
    const target = runner({
      lockByIdForWorkspace: vi.fn(async () => draft({ revision: 4 })),
    })
    const store = new DrizzleCompositionDraftStore(
      {} as never,
      target.transactionRunner,
    )

    await expect(
      store.patchWithRevision({
        workspaceId,
        draftId: draft().id,
        expectedRevision: 3,
        inputs: {},
      }),
    ).rejects.toMatchObject({
      code: 'composition_draft_conflict',
      details: {
        currentRevision: 4,
        currentEtag: '"draft:4"',
        recovery: 'reload-and-review',
      },
    })
    expect(target.transaction.update).not.toHaveBeenCalled()
  })

  it('conceals cross-workspace draft IDs', async () => {
    const target = runner({ lockByIdForWorkspace: vi.fn(async () => null) })
    const store = new DrizzleCompositionDraftStore(
      {} as never,
      target.transactionRunner,
    )
    await expect(
      store.patchWithRevision({
        workspaceId,
        draftId: draft().id,
        expectedRevision: 1,
        inputs: {},
      }),
    ).resolves.toBeNull()
  })
})
