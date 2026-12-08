import { describe, expect, it } from 'vitest'
import {
  computeRenderDigest,
  createGeneratedRun,
  type CreateGeneratedRunRequest,
  type GeneratedRun,
  type GeneratedRunStore,
  type StoreGeneratedRunResult,
} from './create-generated-run'

class InMemoryGeneratedRunStore implements GeneratedRunStore {
  readonly records = new Map<string, GeneratedRun>()

  async createIdempotently(
    candidate: GeneratedRun,
  ): Promise<StoreGeneratedRunResult> {
    const key = `${candidate.workspaceId}:${candidate.idempotencyKey}`
    const existing = this.records.get(key)
    if (existing) return { run: existing, created: false }
    this.records.set(key, candidate)
    return { run: candidate, created: true }
  }
}

const renderedPrompt = '# Task\n\nDo the bounded work.\n'

function request(
  overrides: Partial<CreateGeneratedRunRequest> = {},
): CreateGeneratedRunRequest {
  return {
    workspaceId: 'workspace-1',
    generatedBy: 'user-1',
    sourceDraftId: 'draft-1',
    playbookVersionId: 'playbook-version-1',
    snapshots: {
      playbook: { slug: 'root-cause-bugfix', version: '1.0.0' },
      repositoryProfile: { revisionId: 'profile-revision-1' },
      normalizedInput: { issue: 'The result is incorrect' },
      policy: { autonomyLevel: 'verify' },
      provenance: [{ block: 'mission', source: 'playbook' }],
    },
    lint: { exportReadiness: 'ready', findings: [] },
    renderedPrompt,
    renderDigest: computeRenderDigest(renderedPrompt),
    idempotencyKey: 'generation-request-1',
    ...overrides,
  }
}

function dependencies(
  store: GeneratedRunStore = new InMemoryGeneratedRunStore(),
) {
  let sequence = 0
  return {
    store,
    nextId: () => `run-${++sequence}`,
    now: () => new Date('2026-07-27T12:00:00.000Z'),
  }
}

describe('createGeneratedRun', () => {
  it('stores exact rendered bytes with verified digest and immutable snapshots', async () => {
    const result = await createGeneratedRun(dependencies(), request())

    expect(result.created).toBe(true)
    expect(result.run).toMatchObject({
      id: 'run-1',
      renderedPrompt,
      renderDigest: computeRenderDigest(renderedPrompt),
      generatedAt: '2026-07-27T12:00:00.000Z',
    })
    expect(Object.isFrozen(result.run)).toBe(true)
    expect(Object.isFrozen(result.run.snapshots.playbook)).toBe(true)
    expect(Object.isFrozen(result.run.lint.findings)).toBe(true)
  })

  it('rejects a declared digest that does not match the exact prompt bytes', async () => {
    await expect(
      createGeneratedRun(
        dependencies(),
        request({ renderDigest: '0'.repeat(64) }),
      ),
    ).rejects.toMatchObject({ code: 'generated_run_render_digest_mismatch' })
  })

  it('rejects blocking lint findings before persistence', async () => {
    const store = new InMemoryGeneratedRunStore()
    await expect(
      createGeneratedRun(
        dependencies(store),
        request({
          lint: {
            exportReadiness: 'blocked',
            findings: [
              {
                ruleId: 'safety.protected-path',
                severity: 'error',
                message: 'Protected path is in modification scope',
                source: 'scope',
              },
            ],
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'generated_run_lint_blocked' })
    expect(store.records.size).toBe(0)
  })

  it('returns the original immutable run for a repeated workspace key', async () => {
    const store = new InMemoryGeneratedRunStore()
    const deps = dependencies(store)

    const first = await createGeneratedRun(deps, request())
    const repeated = await createGeneratedRun(deps, request())

    expect(first.created).toBe(true)
    expect(repeated.created).toBe(false)
    expect(repeated.run.id).toBe(first.run.id)
    expect(repeated.run.generatedAt).toBe(first.run.generatedAt)
    expect(store.records.size).toBe(1)
  })

  it.each([
    ['source draft', { sourceDraftId: 'draft-other' }],
    ['prompt bytes', { renderedPrompt: '# Different\n' }],
    [
      'snapshots',
      {
        snapshots: {
          ...request().snapshots,
          normalizedInput: { issue: 'Different input' },
        },
      },
    ],
    [
      'lint result',
      {
        lint: {
          exportReadiness: 'warning' as const,
          findings: [
            {
              ruleId: 'PR001',
              severity: 'warning' as const,
              message: 'A warning',
              source: 'prompt',
            },
          ],
        },
      },
    ],
  ])('rejects a store response with different %s', async (_, changes) => {
    const expected = request()
    const mismatched: GeneratedRun = {
      id: 'run-from-store',
      ...expected,
      sourceDraftId: expected.sourceDraftId ?? null,
      ...(changes as Partial<GeneratedRun>),
      generatedAt: '2026-07-27T12:00:00.000Z',
    }
    const store: GeneratedRunStore = {
      createIdempotently: async () => ({ run: mismatched, created: false }),
    }

    await expect(
      createGeneratedRun(dependencies(store), expected),
    ).rejects.toMatchObject({ code: 'generated_run_store_invariant_failed' })
  })
})
