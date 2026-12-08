import { DomainError } from '@devrunbook/domain'
import { describe, expect, it, vi } from 'vitest'

import type {
  WorkspaceAuthorizationRecord,
  WorkspaceRole,
} from '../auth/workspace-authorization'
import {
  createCompositionDraft,
  formatCompositionDraftEtag,
  getCompositionDraft,
  parseCompositionDraftEtag,
  patchCompositionDraft,
  type CompositionDraft,
  type CompositionDraftStore,
} from './composition-drafts'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'
const draftId = '00000000-0000-4000-8000-000000000003'

function draft(overrides: Partial<CompositionDraft> = {}): CompositionDraft {
  return {
    id: draftId,
    workspaceId,
    playbookVersionId: '00000000-0000-4000-8000-000000000004',
    repositoryProfileRevisionId: null,
    inputs: { request: 'Make the bounded change' },
    scopeOverrides: {},
    policyOverrides: {},
    autonomyLevel: 'verify',
    workMode: 'execute',
    outputFormat: 'prompt',
    lastRenderDigest: null,
    revision: 1,
    createdBy: userId,
    createdAt: '2026-07-27T12:00:00.000Z',
    updatedAt: '2026-07-27T12:00:00.000Z',
    ...overrides,
  }
}

class MemoryStore implements CompositionDraftStore {
  readonly create = vi.fn<CompositionDraftStore['create']>(async () => draft())
  readonly findByIdForWorkspace = vi.fn<
    CompositionDraftStore['findByIdForWorkspace']
  >(async () => draft())
  readonly patchWithRevision = vi.fn<
    CompositionDraftStore['patchWithRevision']
  >(async () => ({ draft: draft({ revision: 2 }), changed: true }))
}

function authorization(role: WorkspaceRole): WorkspaceAuthorizationRecord {
  return {
    userId,
    workspaceId,
    workspaceRole: role,
    instanceRole: 'user',
    userStatus: 'active',
  }
}

function dependencies(
  role: WorkspaceRole = 'owner',
  store = new MemoryStore(),
  record: WorkspaceAuthorizationRecord | null = authorization(role),
) {
  return {
    store,
    authorization: {
      findWorkspaceAuthorization: vi.fn(async () => record),
    },
  }
}

const actor = { userId }
const createRequest = {
  actor,
  workspaceId,
  playbookVersionId: '00000000-0000-4000-8000-000000000004',
  inputs: { request: 'Make the bounded change' },
  autonomyLevel: 'verify',
  workMode: 'execute',
} as const

describe('composition draft authorization', () => {
  it('rejects unauthenticated access before persistence', async () => {
    const target = dependencies()
    await expect(
      getCompositionDraft(target, { actor: null, workspaceId, draftId }),
    ).rejects.toMatchObject({ code: 'authentication_required' })
    expect(target.store.findByIdForWorkspace).not.toHaveBeenCalled()
  })

  it('conceals a missing membership from instance administrators', async () => {
    const target = dependencies('owner', new MemoryStore(), null)
    await expect(
      getCompositionDraft(target, { actor, workspaceId, draftId }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
  })

  it('allows viewers to read but denies autosave mutations', async () => {
    const target = dependencies('viewer')
    await expect(
      getCompositionDraft(target, { actor, workspaceId, draftId }),
    ).resolves.toMatchObject({ etag: '"draft:1"' })
    await expect(
      createCompositionDraft(target, createRequest),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
    await expect(
      patchCompositionDraft(target, {
        actor,
        workspaceId,
        draftId,
        expectedEtag: '"draft:1"',
        patch: { inputs: {} },
      }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
  })

  it.each(['editor', 'owner'] as const)('allows %s writes', async (role) => {
    const target = dependencies(role)
    await expect(
      createCompositionDraft(target, createRequest),
    ).resolves.toMatchObject({
      etag: '"draft:1"',
    })
    await expect(
      patchCompositionDraft(target, {
        actor,
        workspaceId,
        draftId,
        expectedEtag: '"draft:1"',
        patch: { outputFormat: 'markdown' },
      }),
    ).resolves.toMatchObject({ etag: '"draft:2"', changed: true })
  })
})

describe('composition draft validation', () => {
  it('normalizes defaults and freezes JSON before creation', async () => {
    const target = dependencies('editor')
    await createCompositionDraft(target, {
      ...createRequest,
      inputs: { nested: { enabled: true } },
    })

    const request = target.store.create.mock.calls[0]![0]
    expect(request).toMatchObject({
      createdBy: userId,
      repositoryProfileRevisionId: null,
      scopeOverrides: {},
      policyOverrides: {},
      outputFormat: 'prompt',
      lastRenderDigest: null,
    })
    expect(Object.isFrozen(request.inputs)).toBe(true)
    expect(Object.isFrozen(request.inputs.nested)).toBe(true)
  })

  it('rejects non-JSON, invalid enums and digests before persistence', async () => {
    const target = dependencies('editor')
    await expect(
      createCompositionDraft(target, {
        ...createRequest,
        inputs: { invalid: Number.NaN },
      }),
    ).rejects.toBeInstanceOf(DomainError)
    await expect(
      createCompositionDraft(target, {
        ...createRequest,
        autonomyLevel: 'unbounded',
      }),
    ).rejects.toMatchObject({ code: 'composition_draft_invalid' })
    await expect(
      createCompositionDraft(target, {
        ...createRequest,
        lastRenderDigest: 'A'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: 'composition_draft_invalid' })
    expect(target.store.create).not.toHaveBeenCalled()
  })

  it('passes only supplied patch members and parsed CAS revision', async () => {
    const target = dependencies('editor')
    await patchCompositionDraft(target, {
      actor,
      workspaceId,
      draftId,
      expectedEtag: '"draft:12"',
      patch: { repositoryProfileRevisionId: null, inputs: { issue: 'fixed' } },
    })

    expect(target.store.patchWithRevision).toHaveBeenCalledWith({
      workspaceId,
      draftId,
      expectedRevision: 12,
      repositoryProfileRevisionId: null,
      inputs: { issue: 'fixed' },
    })
  })

  it('uses one safe not-found result for inaccessible references and IDs', async () => {
    const createStore = new MemoryStore()
    createStore.create.mockResolvedValue(null)
    await expect(
      createCompositionDraft(
        dependencies('editor', createStore),
        createRequest,
      ),
    ).rejects.toMatchObject({ code: 'composition_draft_not_found' })

    const patchStore = new MemoryStore()
    patchStore.patchWithRevision.mockResolvedValue(null)
    await expect(
      patchCompositionDraft(dependencies('editor', patchStore), {
        actor,
        workspaceId,
        draftId,
        expectedEtag: '"draft:1"',
        patch: { inputs: {} },
      }),
    ).rejects.toMatchObject({ code: 'composition_draft_not_found' })
  })
})

describe('composition draft ETags', () => {
  it('round-trips strong monotonic revisions', () => {
    expect(formatCompositionDraftEtag(12)).toBe('"draft:12"')
    expect(parseCompositionDraftEtag('"draft:12"')).toBe(12)
  })

  it.each(['', 'draft:1', 'W/"draft:1"', '"draft:0"', '"draft:01"'])(
    'rejects malformed value %s',
    (etag) => {
      expect(() => parseCompositionDraftEtag(etag)).toThrowError(
        expect.objectContaining({ code: 'composition_draft_etag_invalid' }),
      )
    },
  )
})
