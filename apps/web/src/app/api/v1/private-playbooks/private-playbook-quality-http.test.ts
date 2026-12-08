import { describe, expect, it, vi } from 'vitest'

import {
  handleCreateNextPrivatePlaybookVersion,
  handlePublishPrivatePlaybook,
  handleReviewPrivatePlaybook,
  type PrivatePlaybookQualityRouteDependencies,
} from './private-playbook-quality-http'

const publicBaseUrl = 'https://devrunbook.example'
const versionId = '00000000-0000-4000-8000-000000000003'
const playbookId = '00000000-0000-4000-8000-000000000004'
const digest = 'a'.repeat(64)
const etag = `"playbook-draft:1:${digest}"`
const actor = {
  userId: '00000000-0000-4000-8000-000000000001',
  instanceRole: 'user' as const,
  workspaceId: '00000000-0000-4000-8000-000000000002',
  workspaceRole: 'editor' as const,
}

function dependencies(): PrivatePlaybookQualityRouteDependencies {
  return {
    publicBaseUrl,
    resolveContext: vi.fn(async () => actor),
    service: {
      review: vi.fn(async () => ({
        digest,
        recorded: true,
        lint: { exportReadiness: 'ready', findings: [] },
      })),
      publishByIdentity: vi.fn(async () => ({
        version: {
          playbookId,
          versionId,
          slug: 'private-example',
          semanticVersion: '1.0.0',
          title: 'Private example',
          lifecycle: 'reviewed',
          draftRevision: 1,
          draftDigest: digest,
          publishedAt: '2026-07-27T12:00:00.000Z',
          updatedAt: '2026-07-27T12:00:00.000Z',
        },
        etag,
      })),
      nextVersion: vi.fn(async (_actor, _sourceVersionId, semanticVersion) => ({
        draft: { versionId, semanticVersion, slug: 'private-example' },
        etag,
      })),
    },
  }
}

function post(path: string, body: unknown, headers = {}) {
  return new Request(`${publicBaseUrl}${path}`, {
    method: 'POST',
    headers: {
      origin: publicBaseUrl,
      'content-type': 'application/json',
      'if-match': etag,
      ...headers,
    },
    body: JSON.stringify(body),
  })
}

describe('private playbook review and publication HTTP boundaries', () => {
  it('records an exact-digest editorial review', async () => {
    const deps = dependencies()
    const response = await handleReviewPrivatePlaybook(
      post(`/api/v1/private-playbooks/${versionId}/review`, {
        limitationsDocumented: true,
        unresolvedSafetyRegression: false,
        note: 'Reviewed safety and limitations.',
      }),
      versionId,
      deps,
    )
    expect(response.status).toBe(200)
    expect(deps.service.review).toHaveBeenCalledWith(
      actor,
      versionId,
      etag,
      expect.objectContaining({ limitationsDocumented: true }),
    )
  })

  it('publishes by immutable identity and returns its ETag', async () => {
    const deps = dependencies()
    const response = await handlePublishPrivatePlaybook(
      post(`/api/v1/playbooks/${playbookId}/versions/1.0.0/publish`, {
        lifecycle: 'reviewed',
      }),
      playbookId,
      '1.0.0',
      deps,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('etag')).toBe(etag)
    expect(deps.service.publishByIdentity).toHaveBeenCalledWith(
      actor,
      playbookId,
      '1.0.0',
      etag,
      'reviewed',
    )
  })

  it('creates a new mutable version from an immutable published version', async () => {
    const deps = dependencies()
    const response = await handleCreateNextPrivatePlaybookVersion(
      post(`/api/v1/private-playbooks/${versionId}/versions`, {
        semanticVersion: '1.1.0',
      }),
      versionId,
      deps,
    )
    expect(response.status).toBe(201)
    expect(response.headers.get('location')).toBe(
      `/api/v1/private-playbooks/${versionId}`,
    )
    expect(deps.service.nextVersion).toHaveBeenCalledWith(
      actor,
      versionId,
      '1.1.0',
    )
  })

  it('rejects missing preconditions, excess fields and stale evidence safely', async () => {
    const missing = await handleReviewPrivatePlaybook(
      post(
        `/api/v1/private-playbooks/${versionId}/review`,
        {
          limitationsDocumented: true,
          unresolvedSafetyRegression: false,
          note: 'Reviewed.',
        },
        { 'if-match': '' },
      ),
      versionId,
      dependencies(),
    )
    expect(missing.status).toBe(422)

    const invalid = await handlePublishPrivatePlaybook(
      post(`/api/v1/playbooks/${playbookId}/versions/1.0.0/publish`, {
        lifecycle: 'reviewed',
        evidence: 'client-claim',
      }),
      playbookId,
      '1.0.0',
      dependencies(),
    )
    expect(invalid.status).toBe(422)

    const deps = dependencies()
    deps.service.publishByIdentity = vi.fn(async () => {
      throw Object.assign(new Error('insufficient'), {
        code: 'private_playbook_quality_evidence_insufficient',
        details: { requirements: [{ id: 'blocking-lint', satisfied: false }] },
      })
    })
    const blocked = await handlePublishPrivatePlaybook(
      post(`/api/v1/playbooks/${playbookId}/versions/1.0.0/publish`, {
        lifecycle: 'reviewed',
      }),
      playbookId,
      '1.0.0',
      deps,
    )
    expect(blocked.status).toBe(422)
    await expect(blocked.json()).resolves.toMatchObject({
      error: {
        code: 'private_playbook_quality_evidence_insufficient',
        details: { requirements: [{ id: 'blocking-lint' }] },
      },
    })
  })
})
