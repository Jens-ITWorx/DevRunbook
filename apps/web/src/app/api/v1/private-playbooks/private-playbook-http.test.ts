import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import type { PrivatePlaybookDraft } from '@devrunbook/application'

import {
  handleExportPrivatePlaybook,
  handleGetPrivatePlaybook,
  handleListPrivatePlaybooks,
  handleUpdatePrivatePlaybook,
  type PrivatePlaybookRouteDependencies,
} from './private-playbook-http'

const publicBaseUrl = 'https://devrunbook.example'
const versionId = '00000000-0000-4000-8000-000000000003'
const actor = {
  userId: '00000000-0000-4000-8000-000000000001',
  instanceRole: 'user' as const,
  workspaceId: '00000000-0000-4000-8000-000000000002',
  workspaceRole: 'editor' as const,
}
const etag = `"playbook-draft:1:${'a'.repeat(64)}"`

function draft(): PrivatePlaybookDraft {
  const content = new TextEncoder().encode('# Mission\n')
  return {
    playbookId: '00000000-0000-4000-8000-000000000004',
    versionId,
    logicalId: 'private-example',
    slug: 'private-example',
    semanticVersion: '1.0.0',
    title: 'Private example',
    lifecycle: 'draft',
    draftRevision: 1,
    draftDigest: 'a'.repeat(64),
    publishedAt: null,
    updatedAt: '2026-07-27T12:00:00.000Z',
    packageApiVersion: 'devrunbook.io/v1alpha1',
    summary: 'Summary',
    category: 'Authoring',
    riskTier: 'low',
    packageJson: {},
    templateText: '# Mission\n',
    files: [
      {
        path: 'prompt.md',
        role: 'template',
        mediaType: 'text/markdown',
        content,
        sizeBytes: content.byteLength,
        sha256: createHash('sha256').update(content).digest('hex'),
        digest: true,
        exportByDefault: true,
      },
    ],
  }
}

function dependencies(): PrivatePlaybookRouteDependencies {
  const value = draft()
  return {
    publicBaseUrl,
    resolveContext: vi.fn(async () => actor),
    service: {
      list: vi.fn(async () => [value]),
      get: vi.fn(async () => ({ draft: value, etag })),
      update: vi.fn(async () => ({
        draft: { ...value, draftRevision: 2 },
        etag: `"playbook-draft:2:${'a'.repeat(64)}"`,
        archiveSha256: 'b'.repeat(64),
      })),
      updateFiles: vi.fn(async () => ({
        draft: { ...value, draftRevision: 2 },
        etag: `"playbook-draft:2:${'a'.repeat(64)}"`,
        packageDigest: 'a'.repeat(64),
      })),
      export: vi.fn(async () => ({
        bytes: new Uint8Array([80, 75, 5, 6]),
        sha256: 'c'.repeat(64),
      })),
    },
  }
}

function get(path = '') {
  return new Request(`${publicBaseUrl}/api/v1/private-playbooks${path}`)
}

function put(headers: Record<string, string> = {}) {
  return new Request(`${publicBaseUrl}/api/v1/private-playbooks/${versionId}`, {
    method: 'PUT',
    headers: {
      origin: publicBaseUrl,
      'content-type': 'application/zip',
      ...headers,
    },
    body: new Uint8Array([1, 2, 3]),
  })
}

describe('private playbook HTTP boundary', () => {
  it('lists workspace drafts and returns safe editable file content', async () => {
    const deps = dependencies()
    const listed = await handleListPrivatePlaybooks(get(), deps)
    expect(listed.status).toBe(200)
    await expect(listed.json()).resolves.toMatchObject({
      items: [{ versionId, lifecycle: 'draft' }],
    })

    const detail = await handleGetPrivatePlaybook(
      get(`/${versionId}`),
      versionId,
      deps,
    )
    expect(detail.headers.get('etag')).toBe(etag)
    await expect(detail.json()).resolves.toMatchObject({
      files: [{ path: 'prompt.md', encoding: 'utf8', content: '# Mission\n' }],
    })
  })

  it('requires optimistic concurrency and same-origin archive updates', async () => {
    const deps = dependencies()
    expect(
      (await handleUpdatePrivatePlaybook(put(), versionId, deps)).status,
    ).toBe(428)

    const updated = await handleUpdatePrivatePlaybook(
      put({ 'if-match': etag }),
      versionId,
      deps,
    )
    expect(updated.status).toBe(200)
    expect(updated.headers.get('etag')).toContain('playbook-draft:2')
    expect(deps.service.update).toHaveBeenCalledWith(
      actor,
      versionId,
      etag,
      expect.any(Uint8Array),
    )
  })

  it('accepts a complete editor inventory with canonical binary encoding', async () => {
    const deps = dependencies()
    const request = new Request(
      `${publicBaseUrl}/api/v1/private-playbooks/${versionId}`,
      {
        method: 'PUT',
        headers: {
          origin: publicBaseUrl,
          'content-type': 'application/json',
          'if-match': etag,
        },
        body: JSON.stringify({
          files: [
            {
              path: 'playbook.yaml',
              role: 'manifest',
              encoding: 'utf8',
              content: 'kind: PlaybookPackage\n',
            },
            {
              path: 'fixture.bin',
              role: 'resource',
              encoding: 'base64',
              content: 'AAE=',
            },
          ],
        }),
      },
    )
    const response = await handleUpdatePrivatePlaybook(request, versionId, deps)
    expect(response.status).toBe(200)
    expect(deps.service.updateFiles).toHaveBeenCalledWith(
      actor,
      versionId,
      etag,
      expect.arrayContaining([
        expect.objectContaining({
          path: 'fixture.bin',
          content: new Uint8Array([0, 1]),
        }),
      ]),
    )
  })

  it('exports an authorized ZIP with a deterministic digest header', async () => {
    const response = await handleExportPrivatePlaybook(
      get(`/${versionId}/export`),
      versionId,
      dependencies(),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/zip')
    expect(response.headers.get('x-devrunbook-archive-sha256')).toBe(
      'c'.repeat(64),
    )
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([80, 75, 5, 6]),
    )
  })

  it('uses a generic not-found response for malformed identifiers', async () => {
    const response = await handleGetPrivatePlaybook(
      get('/not-an-id'),
      'not-an-id',
      dependencies(),
    )
    expect(response.status).toBe(404)
    await expect(response.json()).resolves.toMatchObject({
      error: { code: 'private_playbook_not_found' },
    })
  })
})
