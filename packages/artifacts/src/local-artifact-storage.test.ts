import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { LocalArtifactStorage } from './local-artifact-storage'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true })),
  )
})

async function root(): Promise<string> {
  const value = await mkdtemp(path.join(tmpdir(), 'devrunbook-artifacts-'))
  roots.push(value)
  return value
}

function digest(content: Uint8Array): string {
  return createHash('sha256').update(content).digest('hex')
}

describe('LocalArtifactStorage', () => {
  it('persists immutable bytes that a restarted adapter can read', async () => {
    const artifactRoot = await root()
    const content = new TextEncoder().encode('# deterministic\n')
    const key = 'a'.repeat(64)
    const first = new LocalArtifactStorage(artifactRoot)

    await expect(
      first.putImmutable(key, content, digest(content)),
    ).resolves.toEqual({ created: true })
    await expect(
      first.putImmutable(key, content, digest(content)),
    ).resolves.toEqual({ created: false })

    const restarted = new LocalArtifactStorage(artifactRoot)
    await expect(restarted.read(key)).resolves.toEqual(content)
  })

  it('rejects traversal-shaped keys and relative roots', async () => {
    expect(() => new LocalArtifactStorage('relative/artifacts')).toThrowError(
      expect.objectContaining({ code: 'artifact_storage_root_invalid' }),
    )
    const storage = new LocalArtifactStorage(await root())
    await expect(storage.read('../outside')).rejects.toMatchObject({
      code: 'artifact_storage_key_invalid',
    })
    await expect(storage.read('A'.repeat(64))).rejects.toMatchObject({
      code: 'artifact_storage_key_invalid',
    })
  })

  it('rejects a digest mismatch and conflicting on-disk bytes', async () => {
    const artifactRoot = await root()
    const storage = new LocalArtifactStorage(artifactRoot)
    const key = 'b'.repeat(64)
    const content = new TextEncoder().encode('expected')
    await expect(
      storage.putImmutable(key, content, 'c'.repeat(64)),
    ).rejects.toMatchObject({ code: 'artifact_storage_integrity_failed' })

    const different = new TextEncoder().encode('different')
    await storage.putImmutable(key, different, digest(different))
    await expect(
      storage.putImmutable(key, content, digest(content)),
    ).rejects.toMatchObject({ code: 'artifact_storage_conflict' })
  })

  it('deletes only validated storage keys and treats missing bytes idempotently', async () => {
    const storage = new LocalArtifactStorage(await root())
    const content = new TextEncoder().encode('expired')
    const key = digest(content)
    await storage.putImmutable(key, content, key)

    await expect(storage.deleteIfPresent(key)).resolves.toBe(true)
    await expect(storage.deleteIfPresent(key)).resolves.toBe(false)
    await expect(storage.deleteIfPresent('../outside')).rejects.toMatchObject({
      code: 'artifact_storage_key_invalid',
    })
  })
})
