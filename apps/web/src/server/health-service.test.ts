import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import {
  expectedMigrationCount,
  readRuntimeReadiness,
  verifyWritableArtifactRoot,
} from './health-service'

const environment = {
  DATABASE_URL: 'postgresql://devrunbook:secret@postgres/devrunbook',
  PUBLIC_BASE_URL: 'https://runbook.example.test',
  SESSION_SECRET: 's'.repeat(32),
  INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  INTEGRATION_ENCRYPTION_KEY_VERSION: 'current',
  INTEGRATION_ENCRYPTION_OLD_KEYS: JSON.stringify({
    legacy: Buffer.alloc(32, 8).toString('base64'),
  }),
  CONTENT_ROOT: '/content',
  ARTIFACT_ROOT: '/artifacts',
}

function dependencies(
  overrides: Partial<Parameters<typeof readRuntimeReadiness>[1]> = {},
) {
  return {
    inspectDatabase: vi.fn(async () => ({
      migrationCount: expectedMigrationCount,
      encryptionKeyVersions: ['current', 'legacy'],
    })),
    verifyArtifactRoot: vi.fn(async () => undefined),
    ...overrides,
  }
}

describe('runtime readiness', () => {
  it('creates and removes a real transient probe in a writable root', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'devrunbook-ready-test-'))
    try {
      await expect(verifyWritableArtifactRoot(root)).resolves.toBeUndefined()
    } finally {
      await rm(root, { recursive: true })
    }
  })

  it('requires valid configuration, an exact schema and writable artifacts', async () => {
    const deps = dependencies()
    await expect(readRuntimeReadiness(environment, deps)).resolves.toEqual({
      ready: true,
    })
    expect(deps.inspectDatabase).toHaveBeenCalledWith(environment.DATABASE_URL)
    expect(deps.verifyArtifactRoot).toHaveBeenCalledWith('/artifacts')

    await expect(
      readRuntimeReadiness({ ...environment, SESSION_SECRET: 'short' }, deps),
    ).resolves.toEqual({
      ready: false,
      reason: 'invalid-configuration',
    })
  })

  it('distinguishes database, migration, key-ring and artifact failures', async () => {
    await expect(
      readRuntimeReadiness(
        environment,
        dependencies({
          inspectDatabase: vi.fn(async () =>
            Promise.reject(new Error('offline')),
          ),
        }),
      ),
    ).resolves.toEqual({ ready: false, reason: 'database-unavailable' })

    await expect(
      readRuntimeReadiness(
        environment,
        dependencies({
          inspectDatabase: vi.fn(async () => ({
            migrationCount: expectedMigrationCount - 1,
            encryptionKeyVersions: [],
          })),
        }),
      ),
    ).resolves.toEqual({ ready: false, reason: 'migration-incompatible' })

    await expect(
      readRuntimeReadiness(
        environment,
        dependencies({
          inspectDatabase: vi.fn(async () => ({
            migrationCount: expectedMigrationCount,
            encryptionKeyVersions: ['missing'],
          })),
        }),
      ),
    ).resolves.toEqual({ ready: false, reason: 'encryption-key-unavailable' })

    await expect(
      readRuntimeReadiness(
        environment,
        dependencies({
          verifyArtifactRoot: vi.fn(async () =>
            Promise.reject(new Error('read-only')),
          ),
        }),
      ),
    ).resolves.toEqual({ ready: false, reason: 'artifact-storage-unavailable' })
  })
})
