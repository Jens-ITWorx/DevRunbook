import { describe, expect, it, vi } from 'vitest'

import { createQualityMatrix } from '../quality/static-quality-evaluation'
import type { PrivatePlaybookDraft } from './private-playbook-drafts'
import {
  evaluatePrivatePlaybookStaticCase,
  reviewPrivatePlaybookDraft,
  type PrivatePlaybookQualityDependencies,
} from './private-playbook-quality'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'
const versionId = '00000000-0000-4000-8000-000000000003'
const draftDigest = 'a'.repeat(64)
const etag = `"playbook-draft:1:${draftDigest}"`
const actor = { userId }

function draft(): PrivatePlaybookDraft {
  return {
    playbookId: '00000000-0000-4000-8000-000000000004',
    versionId,
    logicalId: 'private-example',
    slug: 'private-example',
    semanticVersion: '1.0.0',
    title: 'Private example',
    lifecycle: 'draft',
    draftRevision: 1,
    draftDigest,
    publishedAt: null,
    updatedAt: '2026-07-27T12:00:00.000Z',
    packageApiVersion: 'devrunbook.io/v1alpha1',
    summary: 'Summary',
    category: 'Authoring',
    riskTier: 'low',
    packageJson: {
      metadata: { lifecycle: 'draft' },
      package: { files: [] },
      spec: {
        intent: {
          problem: 'Problem',
          outcome: 'Outcome',
          whenToUse: ['Now'],
          whenNotToUse: ['Never'],
        },
        inputs: [],
        autonomy: { min: 'observe', max: 'repair', default: 'verify' },
        workflow: [
          { id: 'inspect', title: 'Inspect', instruction: 'Inspect.' },
        ],
        completion: { criteria: ['Evidence exists.'] },
        reporting: { sections: [{ title: 'Evidence' }] },
      },
      quality: {},
    },
    templateText: '# Mission\n',
    files: [],
  }
}

function dependencies(): PrivatePlaybookQualityDependencies {
  return {
    authorization: {
      findWorkspaceAuthorization: vi.fn(async () => ({
        userId,
        instanceRole: 'user' as const,
        workspaceId,
        workspaceRole: 'editor' as const,
        userStatus: 'active' as const,
      })),
    },
    drafts: {
      listDraftsForWorkspace: vi.fn(async () => []),
      findVersionForWorkspace: vi.fn(async () => draft()),
      createDraft: vi.fn(),
      replaceDraft: vi.fn(),
    },
    quality: {
      attestReview: vi.fn(async () => true),
      upsertStaticCase: vi.fn(async () => 'case-row'),
      appendStaticResult: vi.fn(async () => 'result-row'),
    },
    now: () => new Date('2026-07-27T12:00:00.000Z'),
  }
}

describe('private playbook quality use cases', () => {
  it('records human review bound to the exact current digest and computed lint', async () => {
    const deps = dependencies()
    const result = await reviewPrivatePlaybookDraft(deps, {
      actor,
      workspaceId,
      versionId,
      expectedEtag: etag,
      limitationsDocumented: true,
      unresolvedSafetyRegression: false,
      note: 'Reviewed scope, safety, validation and limitations.',
    })
    expect(result.recorded).toBe(true)
    expect(deps.quality.attestReview).toHaveBeenCalledWith(
      expect.objectContaining({
        attestedDigest: draftDigest,
        reviewedBy: userId,
        limitationsDocumented: true,
      }),
    )
  })

  it('computes and appends literal static evaluation results', async () => {
    const deps = dependencies()
    const target = {
      id: 'private-example',
      version: '1.0.0',
      digest: draftDigest,
    }
    const fixture = {
      id: 'fixture',
      version: '1.0.0',
      digest: 'b'.repeat(64),
      environmentDigest: 'c'.repeat(64),
    }
    const result = await evaluatePrivatePlaybookStaticCase(deps, {
      actor,
      workspaceId,
      versionId,
      expectedEtag: etag,
      evaluationCase: {
        id: 'safe-render',
        version: '1.0.0',
        target,
        fixture,
        expectedHeadings: ['Mission'],
        requiredText: [],
        prohibitedText: ['secret-value'],
        deterministic: true,
      },
      observation: {
        target,
        fixture,
        renderedPrompt: '# Mission\nSafe output.\n',
        renderedPromptDigest: 'd'.repeat(64),
        repeatedRenderDigest: 'd'.repeat(64),
        lintStatus: 'ready',
        evaluatedAt: '2026-07-27T12:00:00.000Z',
      },
      dimensions: createQualityMatrix([]),
      environment: { composer: 'production' },
    })
    expect(result.result.status).toBe('passed')
    expect(result.resultId).toBe('result-row')
  })

  it('rejects stale ETags before recording evidence', async () => {
    await expect(
      reviewPrivatePlaybookDraft(dependencies(), {
        actor,
        workspaceId,
        versionId,
        expectedEtag: `"playbook-draft:2:${draftDigest}"`,
        limitationsDocumented: true,
        unresolvedSafetyRegression: false,
        note: 'Reviewed.',
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_quality_conflict' })
  })
})
