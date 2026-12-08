import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import type { WorkspaceAuthorizationLookup } from '../auth/workspace-authorization'
import { createQualityMatrix } from '../quality/static-quality-evaluation'
import type {
  PrivatePlaybookDraft,
  ValidatedPrivatePlaybookFile,
} from './private-playbook-drafts'
import {
  createNextPrivatePlaybookVersion,
  publishPrivatePlaybookVersion,
  type PrivatePlaybookPublicationCandidate,
  type PrivatePlaybookPublicationDependencies,
} from './private-playbook-publication'

const workspaceId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'
const versionId = '00000000-0000-4000-8000-000000000003'
const digest = 'a'.repeat(64)
const actor = { userId }

function file(
  path: string,
  role: ValidatedPrivatePlaybookFile['role'],
  text: string,
): ValidatedPrivatePlaybookFile {
  const content = new TextEncoder().encode(text)
  return {
    path,
    role,
    mediaType: 'text/markdown',
    content,
    sizeBytes: content.byteLength,
    sha256: createHash('sha256').update(content).digest('hex'),
    digest: true,
    exportByDefault: true,
  }
}

function draft(published = false): PrivatePlaybookDraft {
  return {
    playbookId: '00000000-0000-4000-8000-000000000004',
    versionId,
    logicalId: 'private-example',
    slug: 'private-example',
    semanticVersion: '1.0.0',
    title: 'Private example',
    lifecycle: 'reviewed',
    draftRevision: 3,
    draftDigest: digest,
    publishedAt: published ? '2026-07-27T12:00:00.000Z' : null,
    updatedAt: '2026-07-27T12:00:00.000Z',
    packageApiVersion: 'devrunbook.io/v1alpha1',
    summary: 'Summary',
    category: 'Authoring',
    riskTier: 'low',
    packageJson: {},
    templateText: '# Mission\n',
    files: [
      file('playbook.yaml', 'manifest', 'kind: PlaybookPackage\n'),
      file('CHANGELOG.md', 'changelog', '# Changes\n'),
    ],
  }
}

function candidate(
  overrides: Partial<PrivatePlaybookPublicationCandidate['evidence']> = {},
  published = false,
): PrivatePlaybookPublicationCandidate {
  return {
    draft: draft(published),
    policy: {
      requiredEvaluationCaseIds: ['safe-render'],
      minimumRealWorldRuns: 10,
      maximumFailureRate: 0.05,
      maximumEvidenceAgeDays: 90,
    },
    evidence: {
      schemaAndSemanticValidationPassed: true,
      blockingLintFindingCount: 0,
      humanEditorialReviewCompleted: true,
      limitationsDocumented: true,
      evaluationResults: [],
      currentEvaluationContext: {
        target: { id: versionId, version: '1.0.0', digest },
        fixture: {
          id: 'fixture',
          version: '1.0.0',
          digest: 'b'.repeat(64),
          environmentDigest: 'c'.repeat(64),
        },
      },
      unresolvedSafetyRegression: false,
      realWorldRunCount: 0,
      realWorldFailureCount: 0,
      unaddressedSevereIncidentCount: 0,
      ...overrides,
    },
  }
}

function dependencies(
  initialCandidate = candidate(),
): PrivatePlaybookPublicationDependencies {
  let current = initialCandidate
  const authorization: WorkspaceAuthorizationLookup = {
    findWorkspaceAuthorization: vi.fn(async () => ({
      userId,
      instanceRole: 'user' as const,
      workspaceId,
      workspaceRole: 'editor' as const,
      userStatus: 'active' as const,
    })),
  }
  return {
    authorization,
    now: () => new Date('2026-07-27T12:00:00.000Z'),
    store: {
      findPublicationCandidate: vi.fn(async () => current),
      publishDraft: vi.fn(async (request) => {
        current = {
          ...current,
          draft: {
            ...current.draft,
            lifecycle: request.lifecycle,
            publishedAt: request.now.toISOString(),
          },
        }
        return current.draft
      }),
      createNextDraft: vi.fn(async (request) => ({
        ...current.draft,
        versionId: '00000000-0000-4000-8000-000000000005',
        semanticVersion: request.semanticVersion,
        lifecycle: 'draft' as const,
        draftRevision: 1,
        publishedAt: null,
      })),
    },
  }
}

const etag = `"playbook-draft:3:${digest}"`

describe('private playbook publication', () => {
  it('publishes a reviewed draft with persisted review evidence', async () => {
    const result = await publishPrivatePlaybookVersion(dependencies(), {
      actor,
      workspaceId,
      versionId,
      expectedEtag: etag,
      lifecycle: 'reviewed',
    })
    expect(result.version.publishedAt).toBe('2026-07-27T12:00:00.000Z')
    expect(result.version.lifecycle).toBe('reviewed')
  })

  it('rejects stale or missing evaluation evidence for validated', async () => {
    const current = candidate().evidence.currentEvaluationContext
    const failedOrStale = {
      caseId: 'safe-render',
      caseVersion: '1.0.0',
      target: { ...current.target, digest: 'd'.repeat(64) },
      fixture: current.fixture,
      status: 'passed' as const,
      checks: [],
      evaluatedAt: '2026-07-27T11:00:00.000Z',
      renderedPromptDigest: 'e'.repeat(64),
      dimensions: createQualityMatrix([]),
    }
    await expect(
      publishPrivatePlaybookVersion(
        dependencies(candidate({ evaluationResults: [failedOrStale] })),
        {
          actor,
          workspaceId,
          versionId,
          expectedEtag: etag,
          lifecycle: 'validated',
        },
      ),
    ).rejects.toMatchObject({
      code: 'private_playbook_quality_evidence_insufficient',
    })
  })

  it('rejects stale draft review and a missing changelog', async () => {
    await expect(
      publishPrivatePlaybookVersion(dependencies(), {
        actor,
        workspaceId,
        versionId,
        expectedEtag: `"playbook-draft:2:${digest}"`,
        lifecycle: 'reviewed',
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_publish_conflict' })
    const withoutChangelog = candidate()
    const immutableCandidate = {
      ...withoutChangelog,
      draft: {
        ...withoutChangelog.draft,
        files: withoutChangelog.draft.files.slice(0, 1),
      },
    }
    await expect(
      publishPrivatePlaybookVersion(dependencies(immutableCandidate), {
        actor,
        workspaceId,
        versionId,
        expectedEtag: etag,
        lifecycle: 'reviewed',
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_changelog_required' })
  })

  it('creates a new mutable version from published content', async () => {
    const result = await createNextPrivatePlaybookVersion(
      dependencies(candidate({}, true)),
      {
        actor,
        workspaceId,
        sourceVersionId: versionId,
        semanticVersion: '1.1.0',
      },
    )
    expect(result.draft.semanticVersion).toBe('1.1.0')
    expect(result.draft.lifecycle).toBe('draft')
    expect(result.draft.publishedAt).toBeNull()
  })

  it('never forks an unpublished source or overwrites its version', async () => {
    await expect(
      createNextPrivatePlaybookVersion(dependencies(), {
        actor,
        workspaceId,
        sourceVersionId: versionId,
        semanticVersion: '1.1.0',
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_publish_conflict' })
    await expect(
      createNextPrivatePlaybookVersion(dependencies(candidate({}, true)), {
        actor,
        workspaceId,
        sourceVersionId: versionId,
        semanticVersion: '1.0.0',
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_publish_conflict' })
  })
})
