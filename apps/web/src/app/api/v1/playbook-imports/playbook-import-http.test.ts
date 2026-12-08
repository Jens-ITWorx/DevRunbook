import { describe, expect, it, vi } from 'vitest'

import { ContentValidationError } from '@devrunbook/content'

import { AuthenticatedWorkspaceContextError } from '../../../../server/authenticated-workspace-context'
import {
  handlePlaybookImport,
  type PlaybookImportRouteDependencies,
} from './playbook-import-http'

const publicBaseUrl = 'https://devrunbook.example'
const actor = {
  userId: '00000000-0000-4000-8000-000000000001',
  instanceRole: 'user' as const,
  workspaceId: '00000000-0000-4000-8000-000000000002',
  workspaceRole: 'editor' as const,
}

function request(body = new Uint8Array([1, 2, 3]), headers = {}) {
  return new Request(`${publicBaseUrl}/api/v1/playbook-imports`, {
    method: 'POST',
    headers: {
      'content-type': 'application/zip',
      origin: publicBaseUrl,
      ...headers,
    },
    body,
  })
}

function dependencies(): PlaybookImportRouteDependencies {
  return {
    publicBaseUrl,
    resolveContext: vi.fn(async () => actor),
    service: {
      import: vi.fn(async () => ({
        draft: {
          playbookId: '00000000-0000-4000-8000-000000000004',
          versionId: '00000000-0000-4000-8000-000000000003',
          slug: 'private-example',
          semanticVersion: '1.0.0',
          title: 'Private example',
          lifecycle: 'draft',
          draftRevision: 1,
          draftDigest: 'a'.repeat(64),
          publishedAt: null,
          updatedAt: '2026-07-27T12:00:00.000Z',
        },
        etag: `"playbook-draft:1:${'a'.repeat(64)}"`,
        archiveSha256: 'b'.repeat(64),
      })),
    },
  }
}

describe('playbook import HTTP boundary', () => {
  it('returns an evidence-neutral draft with ETag and safe location', async () => {
    const response = await handlePlaybookImport(request(), dependencies())
    expect(response.status).toBe(201)
    expect(response.headers.get('etag')).toContain('playbook-draft:1')
    expect(response.headers.get('location')).toMatch(/^\/prompt-lab\//u)
    await expect(response.json()).resolves.toMatchObject({
      lifecycle: 'draft',
      slug: 'private-example',
    })
  })

  it('rejects wrong origin, content type and oversized declared bodies', async () => {
    const wrongOrigin = request(new Uint8Array([1]), {
      origin: 'https://attacker.example',
    })
    expect(
      (await handlePlaybookImport(wrongOrigin, dependencies())).status,
    ).toBe(403)
    expect(
      (
        await handlePlaybookImport(
          request(new Uint8Array([1]), { 'content-type': 'text/plain' }),
          dependencies(),
        )
      ).status,
    ).toBe(422)
    expect(
      (
        await handlePlaybookImport(
          request(new Uint8Array([1]), { 'content-length': '99999999' }),
          dependencies(),
        )
      ).status,
    ).toBe(413)
  })

  it('returns structured field-level validation issues', async () => {
    const deps = dependencies()
    deps.service.import = vi.fn(async () => {
      throw new ContentValidationError('Invalid package', [
        {
          path: '/metadata/title',
          code: 'required',
          message: 'title is required',
          remediation: 'Add a title.',
        },
      ])
    })
    const response = await handlePlaybookImport(request(), deps)
    expect(response.status).toBe(422)
    await expect(response.json()).resolves.toMatchObject({
      error: {
        code: 'playbook_validation_failed',
        details: [{ path: '/metadata/title', code: 'required' }],
      },
    })
  })

  it('does not reveal workspace existence on authentication failure', async () => {
    const deps = {
      ...dependencies(),
      resolveContext: vi.fn(async () => {
        throw new AuthenticatedWorkspaceContextError('workspace_access_denied')
      }),
    }
    const response = await handlePlaybookImport(request(), deps)
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'workspace_access_denied', message: 'Access denied' },
    })
  })
})
