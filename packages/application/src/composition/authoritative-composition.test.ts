import { describe, expect, it, vi } from 'vitest'

import type {
  GeneratedRun,
  GeneratedRunStore,
} from '../generated-runs/create-generated-run'
import {
  generateAuthoritativeComposition,
  previewAuthoritativeComposition,
  type AuthoritativeCompositionDependencies,
  type CompositionPlaybookVersion,
} from './authoritative-composition'
import { generateCompositionFromDraft } from './generate-composition-from-draft'

const actor = { userId: 'user-1' }
const workspaceId = 'workspace-1'

function playbook(
  overrides: Partial<CompositionPlaybookVersion> = {},
): CompositionPlaybookVersion {
  return {
    id: 'version-1',
    slug: 'safe-change',
    version: '1.0.0',
    digest: 'a'.repeat(64),
    lifecycle: 'validated',
    manifest: {
      metadata: {
        slug: 'safe-change',
        version: '1.0.0',
        title: 'Safe change',
      },
      spec: {
        intent: { outcome: 'Make a bounded, verified change.' },
        modes: ['plan'],
        autonomy: { min: 'plan', max: 'verify', default: 'plan' },
        inputs: [
          {
            key: 'request',
            type: 'multiline',
            required: true,
            includeInOutput: true,
          },
        ],
        guardrails: [{ id: 'bounded', text: 'Keep the change bounded.' }],
        workflow: [
          {
            id: 'inspect',
            title: 'Inspect',
            instruction: 'Inspect before changing anything.',
          },
        ],
        validation: {
          checks: [
            {
              id: 'verify',
              description: 'Verify the result.',
              evidence: 'Report the relevant check.',
            },
          ],
        },
        completion: { criteria: ['The requested change is verified.'] },
        reporting: {
          sections: [
            {
              title: 'Summary',
              description: 'Report the change and verification evidence.',
            },
          ],
        },
      },
    },
    template: '# Request\n\n{{ inputs.request }}\n',
    ...overrides,
  }
}

function dependencies(
  role: 'viewer' | 'editor' | 'owner' = 'editor',
  version = playbook(),
): AuthoritativeCompositionDependencies {
  return {
    authorization: {
      findWorkspaceAuthorization: vi.fn(async () => ({
        userId: actor.userId,
        workspaceId,
        instanceRole: 'user' as const,
        workspaceRole: role,
        userStatus: 'active' as const,
      })),
    },
    sources: {
      findPublishedPlaybookVersion: vi.fn(async () => version),
      findPublishedPlaybookVersionById: vi.fn(async () => version),
      findRepositoryProfileRevision: vi.fn(async () => null),
    },
  }
}

const request = {
  actor,
  workspaceId,
  playbook: { slug: 'safe-change', version: '1.0.0' },
  inputs: { request: 'Update the documented behavior.' },
  workMode: 'plan',
  autonomyLevel: 'plan' as const,
}

describe('authoritative composition', () => {
  it('loads immutable sources and produces stable server-owned snapshots', async () => {
    const first = await previewAuthoritativeComposition(dependencies(), request)
    const second = await previewAuthoritativeComposition(
      dependencies(),
      request,
    )

    expect(first.preview.renderDigest).toBe(second.preview.renderDigest)
    expect(first.preview.renderedPrompt).toBe(second.preview.renderedPrompt)
    expect(first.preview.lintFindings).toEqual([
      expect.objectContaining({ ruleId: 'PB006', severity: 'warning' }),
    ])
    expect(first.snapshots.playbook).toMatchObject({
      id: 'version-1',
      digest: 'a'.repeat(64),
    })
    expect(first.snapshots.normalizedInput).toEqual({
      request: 'Update the documented behavior.',
    })
    expect(first.snapshots.policy).toMatchObject({ outputFormat: 'prompt' })
  })

  it('generates from server-computed prompt, lint and actor identity', async () => {
    let stored: GeneratedRun | undefined
    const store: GeneratedRunStore = {
      createIdempotently: vi.fn(async (candidate) => {
        stored = candidate
        return { run: candidate, created: true }
      }),
    }

    const result = await generateAuthoritativeComposition(
      {
        ...dependencies(),
        store,
        nextId: () => 'run-1',
        now: () => new Date('2026-07-27T13:00:00.000Z'),
      },
      { ...request, idempotencyKey: 'request-1' },
    )

    expect(result.created).toBe(true)
    expect(stored).toMatchObject({
      generatedBy: actor.userId,
      playbookVersionId: 'version-1',
      lint: { exportReadiness: 'warning' },
    })
    expect(stored?.renderedPrompt).toContain('Update the documented behavior.')
  })

  it('blocks missing required input before immutable persistence', async () => {
    const store: GeneratedRunStore = {
      createIdempotently: vi.fn(),
    }
    await expect(
      generateAuthoritativeComposition(
        {
          ...dependencies(),
          store,
          nextId: () => 'run-1',
          now: () => new Date(),
        },
        { ...request, inputs: {}, idempotencyKey: 'request-1' },
      ),
    ).rejects.toMatchObject({ code: 'generated_run_lint_blocked' })
    expect(store.createIdempotently).not.toHaveBeenCalled()
  })

  it('rejects viewers and mismatched persisted playbook identity', async () => {
    await expect(
      previewAuthoritativeComposition(dependencies('viewer'), request),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
    await expect(
      previewAuthoritativeComposition(
        dependencies('editor', playbook({ slug: 'different' })),
        request,
      ),
    ).rejects.toMatchObject({ code: 'composition_playbook_integrity_failed' })
  })

  it('freezes server-loaded draft state without accepting client composition data', async () => {
    let stored: GeneratedRun | undefined
    const base = dependencies()
    const result = await generateCompositionFromDraft(
      {
        ...base,
        drafts: {
          create: vi.fn(),
          patchWithRevision: vi.fn(),
          findByIdForWorkspace: vi.fn(async () => ({
            id: 'draft-1',
            workspaceId,
            playbookVersionId: 'version-1',
            repositoryProfileRevisionId: null,
            inputs: { request: 'The persisted draft is authoritative.' },
            scopeOverrides: {},
            policyOverrides: {},
            autonomyLevel: 'plan' as const,
            workMode: 'plan' as const,
            outputFormat: 'prompt' as const,
            lastRenderDigest: null,
            revision: 3,
            createdBy: actor.userId,
            createdAt: '2026-07-27T12:00:00.000Z',
            updatedAt: '2026-07-27T12:05:00.000Z',
          })),
        },
        store: {
          createIdempotently: vi.fn(async (candidate) => {
            stored = candidate
            return { run: candidate, created: true }
          }),
        },
        nextId: () => 'run-1',
        now: () => new Date('2026-07-27T13:00:00.000Z'),
      },
      {
        actor,
        workspaceId,
        draftId: 'draft-1',
        idempotencyKey: 'draft-generation-1',
      },
    )

    expect(result.created).toBe(true)
    expect(stored).toMatchObject({
      sourceDraftId: 'draft-1',
      playbookVersionId: 'version-1',
      snapshots: {
        normalizedInput: {
          request: 'The persisted draft is authoritative.',
        },
      },
    })
  })
})
