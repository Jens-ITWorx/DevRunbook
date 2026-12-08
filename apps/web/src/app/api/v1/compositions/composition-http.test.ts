import type {
  ActorContext,
  AuthoritativeCompositionResult,
  GeneratedRun,
} from '@devrunbook/application'
import { describe, expect, it, vi } from 'vitest'

import {
  handleGenerateRun,
  handleGetRun,
  handleListRuns,
  handlePreviewComposition,
  type AuthoritativeCompositionHttpService,
  type AuthoritativeCompositionRouteDependencies,
} from './composition-http'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'
const runId = '00000000-0000-4000-8000-000000000003'
const playbookVersionId = '00000000-0000-4000-8000-000000000004'
const digest = 'a'.repeat(64)
const actor: ActorContext = {
  userId,
  instanceRole: 'user',
  workspaceId,
  workspaceRole: 'owner',
}
const prompt = '# Fix a bounded bug\n\n## Mission\n\nRepair the failure.\n'
const provenance = [
  {
    blockId: 'mission',
    heading: 'Mission',
    startOffset: 0,
    endOffset: prompt.length,
    sources: ['playbook:root-cause-bugfix@1.0.0', 'user-input:request'],
  },
]
const previewResult: AuthoritativeCompositionResult = {
  playbookVersionId,
  repositoryProfileRevisionId: null,
  preview: {
    normalizedInput: { request: 'Repair the failure' },
    compatibility: {
      status: 'unknown',
      reasons: ['No repository profile is selected.'],
      satisfiedCapabilities: [],
      missingCapabilities: [],
      accesses: [],
    },
    resolvedPolicies: {
      precedence: ['platform', 'workspace', 'repository', 'playbook', 'user'],
      platform: { noArbitraryExecution: true },
      repository: {},
      appliedGuardrailIds: ['bounded-scope'],
      unresolvedConditions: [],
      confirmedUnsafeCommandIds: [],
    },
    resolvedScope: {
      includedPaths: ['src'],
      excludedPaths: [],
      protectedPaths: ['.github'],
      generatedPaths: [],
      allowableChangeTypes: ['code'],
      repositoryWideRead: true,
      conflicts: [],
      invalidPaths: [],
      modificationAllowed: true,
    },
    renderedPrompt: prompt,
    renderDigest: digest,
    blocks: [{ id: 'mission', heading: 'Mission', markdown: prompt }],
    provenance,
    conditionAccesses: [
      {
        path: 'inputs.request',
        found: true,
        valueType: 'string',
        result: 'true',
      },
    ],
    lintFindings: [
      {
        ruleId: 'PB006',
        severity: 'warning',
        message: 'No repository profile is selected.',
        source: 'compatibility',
        controlPath: 'repositoryProfileRevisionId',
      },
    ],
    exportReadiness: 'warning',
  },
  snapshots: {
    playbook: {
      id: playbookVersionId,
      slug: 'root-cause-bugfix',
      version: '1.0.0',
      digest,
      lifecycle: 'validated',
      manifest: {},
      template: '# template',
    },
    repositoryProfile: null,
    normalizedInput: { request: 'Repair the failure' },
    policy: {
      workMode: 'execute',
      autonomyLevel: 'verify',
      compatibility: { status: 'unknown' },
      resolvedPolicies: {},
      resolvedScope: { includedPaths: ['src'] },
    },
    provenance,
  },
}
const run: GeneratedRun = {
  id: runId,
  workspaceId,
  generatedBy: userId,
  sourceDraftId: null,
  playbookVersionId,
  snapshots: previewResult.snapshots,
  lint: {
    exportReadiness: 'warning',
    findings: previewResult.preview.lintFindings,
  },
  renderedPrompt: prompt,
  renderDigest: digest,
  idempotencyKey: 'generation-1',
  generatedAt: '2026-07-27T10:00:00.000Z',
}

function service(): AuthoritativeCompositionHttpService {
  return {
    preview: vi.fn(async () => previewResult),
    generate: vi.fn(async () => ({ run, created: true })),
    get: vi.fn(async () => run),
    listArtifacts: vi.fn(async () => []),
    list: vi.fn(async () => ({ items: [run], nextCursor: 'cursor-next' })),
  }
}

function dependencies(
  overrides: Partial<AuthoritativeCompositionRouteDependencies> = {},
): AuthoritativeCompositionRouteDependencies {
  return {
    publicBaseUrl: 'https://devrunbook.example',
    resolveContext: vi.fn(async () => actor),
    service: service(),
    ...overrides,
  }
}

function body(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    playbook: { slug: 'root-cause-bugfix', version: '1.0.0' },
    repositoryProfileRevisionId: null,
    workMode: 'execute',
    autonomyLevel: 'verify',
    inputs: { request: 'Repair the failure' },
    scopeOverrides: { includedPaths: ['src'] },
    outputFormat: 'prompt',
    ...overrides,
  })
}

function post(
  path: string,
  content = body(),
  headers: Record<string, string> = {},
) {
  return new Request(`https://devrunbook.example${path}`, {
    method: 'POST',
    body: content,
    headers: {
      origin: 'https://devrunbook.example',
      'content-type': 'application/json',
      ...headers,
    },
  })
}

async function error(response: Response) {
  return (await response.json()) as {
    error: { code: string; requestId: string; details?: unknown[] }
  }
}

describe('authoritative composition HTTP boundary', () => {
  it('returns byte-stable typed previews from the same authoritative request', async () => {
    const deps = dependencies()
    const first = await handlePreviewComposition(
      post('/api/v1/compositions/preview'),
      deps,
    )
    const second = await handlePreviewComposition(
      post('/api/v1/compositions/preview'),
      deps,
    )
    expect(first.status).toBe(200)
    expect(first.headers.get('cache-control')).toBe('no-store')
    expect(await first.text()).toBe(await second.text())
    expect(deps.service.preview).toHaveBeenCalledWith(actor, {
      playbook: { slug: 'root-cause-bugfix', version: '1.0.0' },
      repositoryProfileRevisionId: null,
      workMode: 'execute',
      autonomyLevel: 'verify',
      inputs: { request: 'Repair the failure' },
      scopeOverrides: { includedPaths: ['src'] },
      outputFormat: 'prompt',
    })
  })

  it('projects blocks, provenance, policies, lint and compatibility without authority-bearing internals', async () => {
    const response = await handlePreviewComposition(
      post('/api/v1/compositions/preview'),
      dependencies(),
    )
    const result = (await response.json()) as Record<string, unknown>
    expect(result).toMatchObject({
      renderDigest: digest,
      exportReadiness: 'warning',
      compatibility: { status: 'unknown' },
      resolvedScope: { protectedPaths: ['.github'] },
    })
    expect(result.blocks).toEqual([
      { id: 'mission', heading: 'Mission', markdown: prompt },
    ])
    expect(JSON.stringify(result.provenance)).toContain('user-input')
    expect(result).not.toHaveProperty('snapshots')
    expect(result).not.toHaveProperty('generatedBy')
  })

  it('rejects every client attempt to spoof authoritative output', async () => {
    for (const field of [
      'renderedPrompt',
      'renderDigest',
      'lintFindings',
      'snapshots',
      'generatedBy',
    ]) {
      const deps = dependencies()
      const response = await handlePreviewComposition(
        post('/api/v1/compositions/preview', body({ [field]: 'spoofed' })),
        deps,
      )
      expect(response.status, field).toBe(422)
      expect((await error(response)).error.code, field).toBe(
        'composition_request_invalid',
      )
      expect(deps.service.preview, field).not.toHaveBeenCalled()
    }
  })

  it('requires same-origin requests and denies viewer preview or generation', async () => {
    const origin = await handlePreviewComposition(
      post('/api/v1/compositions/preview', body(), {
        origin: 'https://attacker.example',
      }),
      dependencies(),
    )
    expect(origin.status).toBe(403)

    const deniedService = service()
    deniedService.preview = vi.fn(async () => {
      throw Object.assign(new Error('private authorization detail'), {
        code: 'workspace_access_denied',
      })
    })
    deniedService.generate = vi.fn(async () => {
      throw Object.assign(new Error('private authorization detail'), {
        code: 'workspace_access_denied',
      })
    })
    const viewer = { ...actor, workspaceRole: 'viewer' } satisfies ActorContext
    const deps = dependencies({
      resolveContext: vi.fn(async () => viewer),
      service: deniedService,
    })
    const preview = await handlePreviewComposition(
      post('/api/v1/compositions/preview'),
      deps,
    )
    const generation = await handleGenerateRun(
      post('/api/v1/runs', body(), { 'idempotency-key': 'generation-1' }),
      deps,
    )
    expect(preview.status).toBe(403)
    expect(generation.status).toBe(403)
    expect(await generation.text()).not.toContain('private authorization')
  })

  it('returns 201 initially and 200 with a replay header for idempotent generation', async () => {
    const createdService = service()
    const created = await handleGenerateRun(
      post('/api/v1/runs', body(), { 'idempotency-key': 'generation-1' }),
      dependencies({ service: createdService }),
    )
    expect(created.status).toBe(201)
    expect(created.headers.get('idempotency-replayed')).toBeNull()
    expect(createdService.generate).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({
        playbook: { slug: 'root-cause-bugfix', version: '1.0.0' },
      }),
      'generation-1',
      undefined,
    )

    const draftId = '00000000-0000-4000-8000-000000000005'
    const draftService = service()
    const fromDraft = await handleGenerateRun(
      post('/api/v1/runs', body(), {
        'idempotency-key': 'generation-draft-1',
        'x-devrunbook-draft-id': draftId,
      }),
      dependencies({ service: draftService }),
    )
    expect(fromDraft.status).toBe(201)
    expect(draftService.generate).toHaveBeenCalledWith(
      actor,
      expect.any(Object),
      'generation-draft-1',
      draftId,
    )

    const replayService = service()
    replayService.generate = vi.fn(async () => ({ run, created: false }))
    const replay = await handleGenerateRun(
      post('/api/v1/runs', body(), { 'idempotency-key': 'generation-1' }),
      dependencies({ service: replayService }),
    )
    expect(replay.status).toBe(200)
    expect(replay.headers.get('idempotency-replayed')).toBe('true')
    expect(await replay.json()).toMatchObject({
      id: runId,
      renderDigest: digest,
      snapshots: { normalizedInput: { request: 'Repair the failure' } },
      artifacts: [],
    })
  })

  it('requires an idempotency key and maps conflicts or blocking findings safely', async () => {
    const missing = await handleGenerateRun(
      post('/api/v1/runs'),
      dependencies(),
    )
    expect(missing.status).toBe(422)
    expect((await error(missing)).error.code).toBe(
      'generated_run_idempotency_key_invalid',
    )

    const conflictService = service()
    conflictService.generate = vi.fn(async () => {
      throw Object.assign(new Error('stored private input'), {
        code: 'generated_run_idempotency_conflict',
      })
    })
    const conflict = await handleGenerateRun(
      post('/api/v1/runs', body(), { 'idempotency-key': 'generation-1' }),
      dependencies({ service: conflictService }),
    )
    expect(conflict.status).toBe(409)
    expect(await conflict.text()).not.toContain('stored private input')

    const blockedService = service()
    blockedService.generate = vi.fn(async () => {
      throw Object.assign(new Error('prompt contained secret-value'), {
        code: 'generated_run_lint_blocked',
        details: { blockingRuleIds: ['SA001'] },
      })
    })
    const blocked = await handleGenerateRun(
      post('/api/v1/runs', body(), { 'idempotency-key': 'generation-2' }),
      dependencies({ service: blockedService }),
    )
    expect(blocked.status).toBe(422)
    const blockedBody = await blocked.text()
    expect(blockedBody).toContain('SA001')
    expect(blockedBody).not.toContain('secret-value')
  })

  it('rejects a malformed source draft id before generation', async () => {
    const draftService = service()
    const response = await handleGenerateRun(
      post('/api/v1/runs', body(), {
        'idempotency-key': 'generation-draft-invalid',
        'x-devrunbook-draft-id': 'not-a-uuid',
      }),
      dependencies({ service: draftService }),
    )
    expect(response.status).toBe(422)
    expect((await error(response)).error.code).toBe(
      'composition_request_invalid',
    )
    expect(draftService.generate).not.toHaveBeenCalled()
  })

  it('returns an immutable generated-task projection and conceals inaccessible ids', async () => {
    const artifactService = service()
    artifactService.listArtifacts = vi.fn(async () => [
      {
        id: '00000000-0000-4000-8000-000000000006',
        workspaceId,
        runId,
        artifactType: 'markdown' as const,
        storageKey: 'f'.repeat(64),
        filename: 'task.md',
        mediaType: 'text/markdown; charset=utf-8',
        sizeBytes: 123n,
        sha256: 'e'.repeat(64),
        expiresAt: '2026-10-25T10:00:00.000Z',
        createdAt: '2026-07-27T10:05:00.000Z',
      },
    ])
    const deps = dependencies({ service: artifactService })
    const response = await handleGetRun(
      new Request(`https://devrunbook.example/api/v1/runs/${runId}`),
      runId,
      deps,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toMatchObject({
      id: runId,
      playbookSlug: 'root-cause-bugfix',
      playbookVersion: '1.0.0',
      playbookDigest: digest,
      workMode: 'execute',
      autonomyLevel: 'verify',
      renderedPrompt: prompt,
      renderDigest: digest,
      artifacts: [
        {
          id: '00000000-0000-4000-8000-000000000006',
          type: 'markdown',
          filename: 'task.md',
          sizeBytes: 123,
          sha256: 'e'.repeat(64),
        },
      ],
    })
    expect(artifactService.listArtifacts).toHaveBeenCalledWith(actor, runId)

    const invalid = await handleGetRun(
      new Request('https://devrunbook.example/api/v1/runs/not-a-uuid'),
      'not-a-uuid',
      dependencies(),
    )
    const hiddenService = service()
    hiddenService.get = vi.fn(async () => {
      throw Object.assign(new Error('cross-workspace run exists'), {
        code: 'generated_run_not_found',
      })
    })
    const hidden = await handleGetRun(
      new Request(`https://devrunbook.example/api/v1/runs/${runId}`),
      runId,
      dependencies({ service: hiddenService }),
    )
    expect(invalid.status).toBe(404)
    expect(hidden.status).toBe(404)
    expect((await error(invalid)).error.code).toBe('generated_run_not_found')
    expect((await error(hidden)).error.code).toBe('generated_run_not_found')
  })

  it('projects historical direct repository-profile snapshots without failing', async () => {
    const historicalRun: GeneratedRun = {
      ...run,
      snapshots: {
        ...run.snapshots,
        repositoryProfile: {
          apiVersion: 'devrunbook.io/v1',
          kind: 'RepositoryProfile',
          metadata: { name: 'historical-repository' },
          spec: {},
        },
      },
    }
    const historicalService = service()
    historicalService.get = vi.fn(async () => historicalRun)
    historicalService.list = vi.fn(async () => ({
      items: [historicalRun],
      nextCursor: null,
    }))
    const deps = dependencies({ service: historicalService })

    const detail = await handleGetRun(
      new Request(`https://devrunbook.example/api/v1/runs/${runId}`),
      runId,
      deps,
    )
    const history = await handleListRuns(
      new Request('https://devrunbook.example/api/v1/runs'),
      deps,
    )

    expect(await detail.json()).toMatchObject({
      repositoryName: 'historical-repository',
      repositoryProfileRevision: null,
      repositoryProfileDigest: null,
    })
    expect(await history.json()).toMatchObject({
      items: [
        {
          repositoryName: 'historical-repository',
          repositoryProfileRevision: null,
          repositoryProfileDigest: null,
        },
      ],
    })
  })

  it('lists immutable generated-task summaries with strict filters and pagination', async () => {
    const deps = dependencies()
    const repositoryId = '00000000-0000-4000-8000-000000000005'
    const response = await handleListRuns(
      new Request(
        `https://devrunbook.example/api/v1/runs?cursor=cursor-1&limit=25&playbookSlug=root-cause-bugfix&repositoryId=${repositoryId}`,
      ),
      deps,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(deps.service.list).toHaveBeenCalledWith(actor, {
      cursor: 'cursor-1',
      limit: 25,
      playbookSlug: 'root-cause-bugfix',
      repositoryId,
    })
    const page = (await response.json()) as {
      items: readonly Record<string, unknown>[]
      nextCursor: string | null
    }
    expect(page).toMatchObject({
      items: [
        {
          id: runId,
          playbookSlug: 'root-cause-bugfix',
          renderDigest: digest,
        },
      ],
      nextCursor: 'cursor-next',
    })
    expect(page.items[0]).not.toHaveProperty('renderedPrompt')
    expect(page.items[0]).not.toHaveProperty('snapshots')
    expect(page.items[0]).not.toHaveProperty('generatedBy')
    expect(page.items[0]).not.toHaveProperty('idempotencyKey')
  })

  it('rejects unknown, duplicate or malformed run-history query parameters', async () => {
    const invalidQueries = [
      'unknown=value',
      'limit=10&limit=20',
      'limit=0',
      'limit=1.5',
      'playbookSlug=Not-Canonical',
      'repositoryId=not-a-uuid',
      'cursor=',
    ]
    for (const query of invalidQueries) {
      const deps = dependencies()
      const response = await handleListRuns(
        new Request(`https://devrunbook.example/api/v1/runs?${query}`),
        deps,
      )
      expect(response.status, query).toBe(422)
      expect((await error(response)).error.code, query).toBe(
        'generated_run_query_invalid',
      )
      expect(deps.service.list, query).not.toHaveBeenCalled()
    }
  })
})
