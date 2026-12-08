import type { ActorContext, CompositionDraft } from '@devrunbook/application'
import { describe, expect, it, vi } from 'vitest'

import {
  handleCreateCompositionDraft,
  handleGetCompositionDraft,
  handlePatchCompositionDraft,
  type CompositionDraftHttpService,
  type CompositionDraftRouteDependencies,
} from './composition-draft-http'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'
const draftId = '00000000-0000-4000-8000-000000000003'
const playbookVersionId = '00000000-0000-4000-8000-000000000004'
const profileRevisionId = '00000000-0000-4000-8000-000000000005'
const actor: ActorContext = {
  userId,
  instanceRole: 'user',
  workspaceId,
  workspaceRole: 'owner',
}
const playbook = { slug: 'root-cause-bugfix', version: '1.0.0' }
const draft: CompositionDraft = {
  id: draftId,
  workspaceId,
  playbookVersionId,
  repositoryProfileRevisionId: profileRevisionId,
  inputs: { summary: 'Fix the bounded failure' },
  scopeOverrides: { includedPaths: ['src'] },
  policyOverrides: {},
  autonomyLevel: 'verify',
  workMode: 'execute',
  outputFormat: 'prompt',
  lastRenderDigest: null,
  revision: 1,
  createdBy: userId,
  createdAt: '2026-07-27T10:00:00.000Z',
  updatedAt: '2026-07-27T10:00:00.000Z',
}

function service(): CompositionDraftHttpService {
  return {
    create: vi.fn(async () => ({
      result: { draft, etag: '"draft:1"' },
      playbook,
    })),
    get: vi.fn(async () => ({
      result: { draft, etag: '"draft:1"' },
      playbook,
    })),
    patch: vi.fn(async () => ({
      result: { draft, etag: '"draft:1"', changed: false },
      playbook,
    })),
  }
}

function dependencies(
  overrides: Partial<CompositionDraftRouteDependencies> = {},
): CompositionDraftRouteDependencies {
  return {
    publicBaseUrl: 'https://devrunbook.example',
    resolveContext: vi.fn(async () => actor),
    service: service(),
    ...overrides,
  }
}

function request(
  path: string,
  method: 'POST' | 'PATCH',
  body: string | ArrayBuffer,
  headers: Record<string, string> = {},
) {
  return new Request(`https://devrunbook.example${path}`, {
    method,
    body,
    headers: {
      origin: 'https://devrunbook.example',
      'content-type': 'application/json',
      ...headers,
    },
  })
}

function createBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    playbook,
    repositoryProfileRevisionId: profileRevisionId,
    workMode: 'execute',
    autonomyLevel: 'verify',
    inputs: { summary: 'Fix the bounded failure' },
    scopeOverrides: { includedPaths: ['src'] },
    ...overrides,
  })
}

async function error(response: Response) {
  return (await response.json()) as {
    error: {
      code: string
      requestId: string
      details?: readonly Record<string, unknown>[]
    }
  }
}

describe('composition draft HTTP boundary', () => {
  it('creates a strict draft and returns the OpenAPI envelope with a strong ETag', async () => {
    const deps = dependencies()
    const response = await handleCreateCompositionDraft(
      request('/api/v1/compositions/drafts', 'POST', createBody()),
      deps,
    )

    expect(response.status).toBe(201)
    expect(response.headers.get('etag')).toBe('"draft:1"')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(deps.service.create).toHaveBeenCalledWith(actor, playbook, {
      repositoryProfileRevisionId: profileRevisionId,
      workMode: 'execute',
      autonomyLevel: 'verify',
      inputs: { summary: 'Fix the bounded failure' },
      scopeOverrides: { includedPaths: ['src'] },
      outputFormat: 'prompt',
    })
    expect(await response.json()).toEqual({
      id: draftId,
      revision: 1,
      request: {
        playbook,
        repositoryProfileRevisionId: profileRevisionId,
        workMode: 'execute',
        autonomyLevel: 'verify',
        inputs: draft.inputs,
        scopeOverrides: draft.scopeOverrides,
        outputFormat: 'prompt',
      },
      lastRenderDigest: null,
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
    })
  })

  it('reads only the authorized workspace projection and conceals invalid or inaccessible ids', async () => {
    const deps = dependencies()
    const found = await handleGetCompositionDraft(
      new Request(
        `https://devrunbook.example/api/v1/compositions/drafts/${draftId}`,
      ),
      draftId,
      deps,
    )
    expect(found.status).toBe(200)
    expect(found.headers.get('etag')).toBe('"draft:1"')
    expect(deps.service.get).toHaveBeenCalledWith(actor, draftId)

    const invalid = await handleGetCompositionDraft(
      new Request(
        'https://devrunbook.example/api/v1/compositions/drafts/not-a-uuid',
      ),
      'not-a-uuid',
      dependencies(),
    )
    const concealedService = service()
    concealedService.get = vi.fn(async () => {
      throw Object.assign(new Error('hidden'), {
        code: 'composition_draft_not_found',
      })
    })
    const concealed = await handleGetCompositionDraft(
      new Request(
        `https://devrunbook.example/api/v1/compositions/drafts/${draftId}`,
      ),
      draftId,
      dependencies({ service: concealedService }),
    )
    expect(invalid.status).toBe(404)
    expect(concealed.status).toBe(404)
    expect((await error(invalid)).error.code).toBe(
      'composition_draft_not_found',
    )
    expect((await error(concealed)).error.code).toBe(
      'composition_draft_not_found',
    )
  })

  it('requires same-origin JSON mutations and denies viewer writes safely', async () => {
    const crossOrigin = await handleCreateCompositionDraft(
      request('/api/v1/compositions/drafts', 'POST', createBody(), {
        origin: 'https://attacker.example',
      }),
      dependencies(),
    )
    expect(crossOrigin.status).toBe(403)
    expect((await error(crossOrigin)).error.code).toBe('invalid_origin')

    const wrongType = await handleCreateCompositionDraft(
      request('/api/v1/compositions/drafts', 'POST', createBody(), {
        'content-type': 'text/plain',
      }),
      dependencies(),
    )
    expect(wrongType.status).toBe(422)
    expect((await error(wrongType)).error.code).toBe(
      'composition_content_type_unsupported',
    )

    const wrongCharset = await handleCreateCompositionDraft(
      request('/api/v1/compositions/drafts', 'POST', createBody(), {
        'content-type': 'application/json; charset=iso-8859-1',
      }),
      dependencies(),
    )
    expect(wrongCharset.status).toBe(422)

    const viewerService = service()
    viewerService.create = vi.fn(async () => {
      throw Object.assign(new Error('internal authorization detail'), {
        code: 'workspace_access_denied',
      })
    })
    const denied = await handleCreateCompositionDraft(
      request('/api/v1/compositions/drafts', 'POST', createBody()),
      dependencies({
        resolveContext: vi.fn(
          async () =>
            ({ ...actor, workspaceRole: 'viewer' }) satisfies ActorContext,
        ),
        service: viewerService,
      }),
    )
    expect(denied.status).toBe(403)
    expect(await denied.text()).not.toContain('internal authorization detail')
  })

  it('rejects duplicate keys, unknown properties, invalid UTF-8 and oversized streams', async () => {
    const duplicate = await handleCreateCompositionDraft(
      request(
        '/api/v1/compositions/drafts',
        'POST',
        '{"playbook":{"slug":"one","slug":"two","version":"1.0.0"},"workMode":"execute","autonomyLevel":"verify","inputs":{}}',
      ),
      dependencies(),
    )
    expect(duplicate.status).toBe(422)
    expect((await error(duplicate)).error.code).toBe(
      'composition_json_duplicate_key',
    )

    const unknown = await handleCreateCompositionDraft(
      request(
        '/api/v1/compositions/drafts',
        'POST',
        createBody({ clientComputedReadiness: 'ready' }),
      ),
      dependencies(),
    )
    expect(unknown.status).toBe(422)
    expect((await error(unknown)).error.code).toBe(
      'composition_request_invalid',
    )

    const invalidUtf8 = await handleCreateCompositionDraft(
      request(
        '/api/v1/compositions/drafts',
        'POST',
        new Uint8Array([0xff]).buffer,
      ),
      dependencies(),
    )
    expect(invalidUtf8.status).toBe(422)
    expect((await error(invalidUtf8)).error.code).toBe(
      'composition_request_utf8_invalid',
    )

    const oversizedService = service()
    const oversized = await handleCreateCompositionDraft(
      request(
        '/api/v1/compositions/drafts',
        'POST',
        new Uint8Array(1_048_577).buffer,
      ),
      dependencies({ service: oversizedService }),
    )
    expect(oversized.status).toBe(413)
    expect((await error(oversized)).error.code).toBe(
      'composition_request_too_large',
    )
    expect(oversizedService.create).not.toHaveBeenCalled()
  })

  it('validates UUIDs and governed enum values before invoking the service', async () => {
    const deps = dependencies()
    const badProfile = await handleCreateCompositionDraft(
      request(
        '/api/v1/compositions/drafts',
        'POST',
        createBody({ repositoryProfileRevisionId: '../other-workspace' }),
      ),
      deps,
    )
    expect(badProfile.status).toBe(422)

    const badMode = await handleCreateCompositionDraft(
      request(
        '/api/v1/compositions/drafts',
        'POST',
        createBody({ workMode: 'run-shell' }),
      ),
      deps,
    )
    expect(badMode.status).toBe(422)

    const traversal = await handleCreateCompositionDraft(
      request(
        '/api/v1/compositions/drafts',
        'POST',
        createBody({ scopeOverrides: { includedPaths: ['../secrets'] } }),
      ),
      deps,
    )
    expect(traversal.status).toBe(422)
    expect(deps.service.create).not.toHaveBeenCalled()
  })

  it('requires a valid If-Match before parsing or patching', async () => {
    const deps = dependencies()
    const missing = await handlePatchCompositionDraft(
      request(
        `/api/v1/compositions/drafts/${draftId}`,
        'PATCH',
        JSON.stringify({ autonomyLevel: 'repair' }),
      ),
      draftId,
      deps,
    )
    expect(missing.status).toBe(428)
    expect((await error(missing)).error.code).toBe(
      'composition_draft_precondition_required',
    )
    expect(deps.service.patch).not.toHaveBeenCalled()

    const malformedService = service()
    const malformed = await handlePatchCompositionDraft(
      request(
        `/api/v1/compositions/drafts/${draftId}`,
        'PATCH',
        JSON.stringify({ autonomyLevel: 'repair' }),
        { 'if-match': 'W/"draft:1"' },
      ),
      draftId,
      dependencies({ service: malformedService }),
    )
    expect(malformed.status).toBe(422)
    expect(malformedService.patch).not.toHaveBeenCalled()
  })

  it('returns the current ETag and safe recovery detail for stale patches', async () => {
    const staleService = service()
    staleService.patch = vi.fn(async () => {
      throw Object.assign(new Error('postgres://user:secret@db/private'), {
        code: 'composition_draft_conflict',
        details: {
          currentRevision: 2,
          currentEtag: '"draft:2"',
          recovery: 'reload-and-review',
          secret: 'must not escape',
        },
      })
    })
    const response = await handlePatchCompositionDraft(
      request(
        `/api/v1/compositions/drafts/${draftId}`,
        'PATCH',
        JSON.stringify({ autonomyLevel: 'repair' }),
        { 'if-match': '"draft:1"' },
      ),
      draftId,
      dependencies({ service: staleService }),
    )
    expect(response.status).toBe(409)
    expect(response.headers.get('etag')).toBe('"draft:2"')
    const body = await response.text()
    expect(body).toContain('reload-and-review')
    expect(body).not.toContain('secret')
    expect(body).not.toContain('postgres://')
  })

  it('patches an allowed field and never reflects unexpected failures', async () => {
    const deps = dependencies()
    const patched = await handlePatchCompositionDraft(
      request(
        `/api/v1/compositions/drafts/${draftId}`,
        'PATCH',
        JSON.stringify({ autonomyLevel: 'repair' }),
        { 'if-match': '"draft:1"' },
      ),
      draftId,
      deps,
    )
    expect(patched.status).toBe(200)
    expect(deps.service.patch).toHaveBeenCalledWith(
      actor,
      draftId,
      '"draft:1"',
      { autonomyLevel: 'repair' },
    )

    const digestDeps = dependencies()
    const digestPatch = await handlePatchCompositionDraft(
      request(
        `/api/v1/compositions/drafts/${draftId}`,
        'PATCH',
        JSON.stringify({ lastRenderDigest: 'b'.repeat(64) }),
        { 'if-match': '"draft:1"' },
      ),
      draftId,
      digestDeps,
    )
    expect(digestPatch.status).toBe(200)
    expect(digestDeps.service.patch).toHaveBeenCalledWith(
      actor,
      draftId,
      '"draft:1"',
      { lastRenderDigest: 'b'.repeat(64) },
    )

    const unavailableService = service()
    unavailableService.get = vi.fn(async () => {
      throw new Error('postgres://operator:secret@database/internal')
    })
    const unavailable = await handleGetCompositionDraft(
      new Request(
        `https://devrunbook.example/api/v1/compositions/drafts/${draftId}`,
      ),
      draftId,
      dependencies({ service: unavailableService }),
    )
    expect(unavailable.status).toBe(503)
    const body = await unavailable.text()
    expect(body).not.toContain('secret')
    expect(JSON.parse(body).error.requestId).toMatch(/^[0-9a-f-]{36}$/u)
  })
})
