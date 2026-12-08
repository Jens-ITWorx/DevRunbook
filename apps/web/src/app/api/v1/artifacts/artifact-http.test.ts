import type {
  ActorContext,
  GeneratedArtifactMetadata,
} from '@devrunbook/application'
import { describe, expect, it, vi } from 'vitest'

import {
  contentDisposition,
  handleCreateGeneratedArtifact,
  handleDownloadGeneratedArtifact,
  type GeneratedArtifactHttpService,
  type GeneratedArtifactRouteDependencies,
} from './artifact-http'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'
const runId = '00000000-0000-4000-8000-000000000003'
const artifactId = '00000000-0000-4000-8000-000000000004'
const actor: ActorContext = {
  userId,
  workspaceId,
  instanceRole: 'user',
  workspaceRole: 'editor',
}
const metadata: GeneratedArtifactMetadata = {
  id: artifactId,
  workspaceId,
  runId,
  artifactType: 'markdown',
  storageKey: 'a'.repeat(64),
  filename: 'DevRunbook-résumé-TASK.md',
  mediaType: 'text/markdown; charset=utf-8',
  sizeBytes: 7n,
  sha256: 'b'.repeat(64),
  expiresAt: '2026-10-25T12:00:00.000Z',
  createdAt: '2026-07-27T12:00:00.000Z',
}

function service(created = true): GeneratedArtifactHttpService {
  return {
    create: vi.fn(async () => ({ artifact: metadata, created })),
    download: vi.fn(async () => ({
      artifact: metadata,
      content: new TextEncoder().encode('# Task\n'),
    })),
  }
}

function dependencies(
  overrides: Partial<GeneratedArtifactRouteDependencies> = {},
): GeneratedArtifactRouteDependencies {
  return {
    publicBaseUrl: 'https://devrunbook.example',
    resolveContext: vi.fn(async () => actor),
    service: service(),
    ...overrides,
  }
}

function post(
  body = '{"type":"markdown"}',
  headers: Readonly<Record<string, string>> = {},
): Request {
  return new Request(
    `https://devrunbook.example/api/v1/runs/${runId}/artifacts`,
    {
      method: 'POST',
      body,
      headers: {
        Origin: 'https://devrunbook.example',
        'Content-Type': 'application/json',
        'Idempotency-Key': 'artifact-export-1',
        ...headers,
      },
    },
  )
}

describe('generated artifact HTTP boundary', () => {
  it('creates synchronous artifacts and reports exact idempotent replays', async () => {
    const createdService = service()
    const created = await handleCreateGeneratedArtifact(
      post(),
      runId,
      dependencies({ service: createdService }),
    )
    expect(created.status).toBe(201)
    expect(created.headers.get('location')).toBe(
      `/api/v1/artifacts/${artifactId}/download`,
    )
    expect(created.headers.get('cache-control')).toBe('no-store')
    expect(created.headers.get('x-content-type-options')).toBe('nosniff')
    expect(createdService.create).toHaveBeenCalledWith(
      actor,
      runId,
      'markdown',
      'artifact-export-1',
    )
    expect(await created.json()).toMatchObject({
      id: artifactId,
      runId,
      type: 'markdown',
      sizeBytes: 7,
      downloadUrl: `/api/v1/artifacts/${artifactId}/download`,
    })

    const replay = await handleCreateGeneratedArtifact(
      post(),
      runId,
      dependencies({ service: service(false) }),
    )
    expect(replay.status).toBe(200)
    expect(replay.headers.get('idempotency-replayed')).toBe('true')
  })

  it('rejects cross-origin, viewer, malformed, duplicate and unsupported requests safely', async () => {
    const crossOrigin = await handleCreateGeneratedArtifact(
      post('{"type":"markdown"}', { Origin: 'https://attacker.example' }),
      runId,
      dependencies(),
    )
    expect(crossOrigin.status).toBe(403)

    const denied = service()
    denied.create = vi.fn(async () => {
      throw Object.assign(new Error('private membership detail'), {
        code: 'workspace_access_denied',
      })
    })
    const viewer = await handleCreateGeneratedArtifact(
      post(),
      runId,
      dependencies({ service: denied }),
    )
    expect(viewer.status).toBe(403)
    expect(await viewer.text()).not.toContain('private membership')

    for (const request of [
      post('{"type":"markdown","type":"prompt_text"}'),
      post('{"type":"support_bundle"}'),
      post('{"type":"markdown","content":"spoofed"}'),
      post('{"type":"markdown"}', { 'Idempotency-Key': '' }),
    ]) {
      const response = await handleCreateGeneratedArtifact(
        request,
        runId,
        dependencies(),
      )
      expect(response.status).toBe(422)
    }
  })

  it('allows authorized viewer downloads with safe immutable headers', async () => {
    const viewer = { ...actor, workspaceRole: 'viewer' } satisfies ActorContext
    const downloadService = service()
    const response = await handleDownloadGeneratedArtifact(
      new Request(
        `https://devrunbook.example/api/v1/artifacts/${artifactId}/download`,
      ),
      artifactId,
      dependencies({
        resolveContext: vi.fn(async () => viewer),
        service: downloadService,
      }),
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(
      'text/markdown; charset=utf-8',
    )
    expect(response.headers.get('content-length')).toBe('7')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('x-devrunbook-artifact-sha256')).toBe(
      metadata.sha256,
    )
    expect(response.headers.get('content-disposition')).toBe(
      contentDisposition(metadata.filename),
    )
    expect(response.headers.get('content-disposition')).toContain(
      "filename*=UTF-8''DevRunbook-r%C3%A9sum%C3%A9-TASK.md",
    )
    expect(await response.text()).toBe('# Task\n')
    expect(downloadService.download).toHaveBeenCalledWith(viewer, artifactId)
  })

  it('conceals invalid ids and refuses metadata-controlled active content types', async () => {
    const invalid = await handleDownloadGeneratedArtifact(
      new Request(
        'https://devrunbook.example/api/v1/artifacts/not-uuid/download',
      ),
      'not-uuid',
      dependencies(),
    )
    expect(invalid.status).toBe(404)

    const unsafe = service()
    unsafe.download = vi.fn(async () => ({
      artifact: { ...metadata, mediaType: 'text/html' },
      content: new TextEncoder().encode('<script>bad</script>'),
    }))
    const refused = await handleDownloadGeneratedArtifact(
      new Request(
        `https://devrunbook.example/api/v1/artifacts/${artifactId}/download`,
      ),
      artifactId,
      dependencies({ service: unsafe }),
    )
    expect(refused.status).toBe(503)
    expect(refused.headers.get('content-type')).toContain('application/json')
    expect(await refused.text()).not.toContain('<script>')
  })
})
