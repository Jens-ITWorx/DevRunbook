import type { ActorContext } from '@devrunbook/application'
import { RunPackError } from '@devrunbook/artifacts'
import { describe, expect, it, vi } from 'vitest'

import {
  handleVerifyRunPackImport,
  type RunPackImportRouteDependencies,
} from './run-pack-import-http'

const actor: ActorContext = {
  userId: '019fa0c7-e928-4720-b3f5-3c703b8a7ab6',
  workspaceId: '129fa0c7-e928-4720-b3f5-3c703b8a7ab6',
  workspaceRole: 'viewer',
  instanceRole: 'user',
}

function dependencies(
  overrides: Partial<RunPackImportRouteDependencies> = {},
): RunPackImportRouteDependencies {
  return {
    publicBaseUrl: 'https://devrunbook.example',
    maximumArchiveBytes: 16,
    resolveContext: vi.fn(async () => actor),
    service: {
      verify: vi.fn(async () => ({
        runId: '229fa0c7-e928-4720-b3f5-3c703b8a7ab6',
        rootDirectory: 'DevRunbook-safe-run',
        archiveSha256: 'a'.repeat(64),
        manifestDigest: 'b'.repeat(64),
        renderDigest: 'c'.repeat(64),
        fileCount: 4,
      })),
    },
    ...overrides,
  }
}

function request(
  body: Uint8Array = new Uint8Array([0x50, 0x4b]),
  headers: Readonly<Record<string, string>> = {},
): Request {
  return new Request('https://devrunbook.example/api/v1/run-pack-imports', {
    method: 'POST',
    body: body.buffer.slice(
      body.byteOffset,
      body.byteOffset + body.byteLength,
    ) as ArrayBuffer,
    headers: {
      Origin: 'https://devrunbook.example',
      'Content-Type': 'application/zip',
      ...headers,
    },
  })
}

describe('Run Pack import HTTP boundary', () => {
  it('accepts a bounded archive for authorized read-only verification', async () => {
    const target = dependencies()
    const result = await handleVerifyRunPackImport(request(), target)

    expect(result.status).toBe(200)
    expect(result.headers.get('cache-control')).toBe('no-store')
    expect(target.service.verify).toHaveBeenCalledWith(
      actor,
      new Uint8Array([0x50, 0x4b]),
    )
    expect(await result.json()).toMatchObject({
      rootDirectory: 'DevRunbook-safe-run',
      fileCount: 4,
    })
  })

  it('rejects cross-origin, wrong media type, and oversized bodies before verification', async () => {
    for (const candidate of [
      request(undefined, { Origin: 'https://attacker.example' }),
      request(undefined, { 'Content-Type': 'application/octet-stream' }),
      request(new Uint8Array(17)),
      request(undefined, { 'Content-Length': '17' }),
    ]) {
      const target = dependencies()
      const result = await handleVerifyRunPackImport(candidate, target)
      expect([403, 413, 422]).toContain(result.status)
      expect(target.service.verify).not.toHaveBeenCalled()
    }
  })

  it('maps hostile archives and historical identity mismatches without internals', async () => {
    const hostile = dependencies({
      service: {
        verify: vi.fn(async () => {
          throw new RunPackError(
            'run_pack_path_unsafe',
            '../../secret',
            'private parser detail',
          )
        }),
      },
    })
    const rejected = await handleVerifyRunPackImport(request(), hostile)
    expect(rejected.status).toBe(422)
    const rejectedBody = await rejected.text()
    expect(rejectedBody).not.toContain('private parser detail')
    expect(rejectedBody).not.toContain('../../secret')

    const mismatch = dependencies({
      service: {
        verify: vi.fn(async () => {
          throw Object.assign(new Error('private snapshot detail'), {
            code: 'run_pack_historical_identity_mismatch',
          })
        }),
      },
    })
    const conflict = await handleVerifyRunPackImport(request(), mismatch)
    expect(conflict.status).toBe(409)
    expect(await conflict.text()).not.toContain('private snapshot detail')
  })
})
