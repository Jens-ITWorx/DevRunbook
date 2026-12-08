import type { GeneratedArtifactMetadata } from '@devrunbook/application'
import { describe, expect, it } from 'vitest'

import {
  DrizzleGeneratedArtifactStore,
  type GeneratedArtifactTransaction,
  type GeneratedArtifactTransactionRunner,
} from './generated-artifact-store'

const artifact: GeneratedArtifactMetadata = {
  id: '00000000-0000-4000-8000-000000000101',
  workspaceId: '00000000-0000-4000-8000-000000000102',
  runId: '00000000-0000-4000-8000-000000000103',
  artifactType: 'markdown',
  storageKey: 'a'.repeat(64),
  filename: 'run.md',
  mediaType: 'text/markdown',
  sizeBytes: 6n,
  sha256: 'b'.repeat(64),
  expiresAt: null,
  createdAt: '2026-07-27T12:00:00.000Z',
}

class MemoryRunner implements GeneratedArtifactTransactionRunner {
  stored: GeneratedArtifactMetadata | null = null
  runExists = true
  storageOwner: string | null = null
  locks: string[] = []

  async run<T>(
    work: (transaction: GeneratedArtifactTransaction) => Promise<T>,
  ): Promise<T> {
    return work({
      acquireIdempotencyLock: async (id) => {
        this.locks.push(id)
      },
      findById: async (id) => (this.stored?.id === id ? this.stored : null),
      findIdByStorageKey: async () => this.storageOwner,
      runBelongsToWorkspace: async () => this.runExists,
      insert: async (candidate) => {
        this.stored = candidate
        return candidate
      },
    })
  }
}

describe('DrizzleGeneratedArtifactStore', () => {
  it('serializes creation and returns an exact retry', async () => {
    const runner = new MemoryRunner()
    const store = new DrizzleGeneratedArtifactStore(runner, {} as never)

    await expect(store.createIdempotently(artifact)).resolves.toEqual({
      artifact,
      created: true,
    })
    await expect(store.createIdempotently(artifact)).resolves.toEqual({
      artifact,
      created: false,
    })
    expect(runner.locks).toEqual([artifact.id, artifact.id])
  })

  it('rejects changed retries and cross-workspace run references', async () => {
    const runner = new MemoryRunner()
    const store = new DrizzleGeneratedArtifactStore(runner, {} as never)
    await store.createIdempotently(artifact)
    await expect(
      store.createIdempotently({ ...artifact, filename: 'changed.md' }),
    ).rejects.toMatchObject({ code: 'generated_artifact_idempotency_conflict' })

    runner.stored = null
    runner.runExists = false
    await expect(store.createIdempotently(artifact)).rejects.toMatchObject({
      code: 'generated_artifact_run_not_found',
    })
  })

  it('rejects reuse of a storage key by another artifact', async () => {
    const runner = new MemoryRunner()
    runner.storageOwner = '00000000-0000-4000-8000-000000000999'
    const store = new DrizzleGeneratedArtifactStore(runner, {} as never)
    await expect(store.createIdempotently(artifact)).rejects.toMatchObject({
      code: 'generated_artifact_storage_key_conflict',
    })
  })
})
