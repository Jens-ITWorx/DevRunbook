import { createHash } from 'node:crypto'
import { mkdir, open, readFile, unlink } from 'node:fs/promises'
import path from 'node:path'

const storageKeyPattern = /^[0-9a-f]{64}$/

export class ArtifactStorageError extends Error {
  constructor(
    readonly code:
      | 'artifact_storage_root_invalid'
      | 'artifact_storage_key_invalid'
      | 'artifact_storage_conflict'
      | 'artifact_storage_not_found'
      | 'artifact_storage_integrity_failed',
    message: string,
  ) {
    super(message)
    this.name = 'ArtifactStorageError'
  }
}

function sha256(content: Uint8Array): string {
  return createHash('sha256').update(content).digest('hex')
}

function assertDigest(digest: string): void {
  if (!storageKeyPattern.test(digest)) {
    throw new ArtifactStorageError(
      'artifact_storage_integrity_failed',
      'Artifact digest must be a lowercase SHA-256 value',
    )
  }
}

/**
 * Local immutable byte storage. Storage keys are opaque SHA-256-shaped values;
 * no caller-controlled filename or path segment reaches the filesystem.
 */
export class LocalArtifactStorage {
  readonly root: string

  constructor(artifactRoot: string) {
    if (!path.isAbsolute(artifactRoot)) {
      throw new ArtifactStorageError(
        'artifact_storage_root_invalid',
        'ARTIFACT_ROOT must be an absolute path',
      )
    }
    this.root = path.resolve(artifactRoot)
  }

  private resolveKey(storageKey: string): string {
    if (!storageKeyPattern.test(storageKey)) {
      throw new ArtifactStorageError(
        'artifact_storage_key_invalid',
        'Artifact storage key is invalid',
      )
    }
    const target = path.resolve(
      this.root,
      storageKey.slice(0, 2),
      storageKey.slice(2),
    )
    const relative = path.relative(this.root, target)
    if (
      relative.length === 0 ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      throw new ArtifactStorageError(
        'artifact_storage_key_invalid',
        'Artifact storage key escapes ARTIFACT_ROOT',
      )
    }
    return target
  }

  async putImmutable(
    storageKey: string,
    content: Uint8Array,
    expectedSha256: string,
  ): Promise<{ readonly created: boolean }> {
    assertDigest(expectedSha256)
    if (sha256(content) !== expectedSha256) {
      throw new ArtifactStorageError(
        'artifact_storage_integrity_failed',
        'Artifact bytes do not match their declared digest',
      )
    }
    const target = this.resolveKey(storageKey)
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
    let file
    try {
      file = await open(target, 'wx', 0o600)
      await file.writeFile(content)
      await file.sync()
      return Object.freeze({ created: true })
    } catch (error) {
      if (!isAlreadyExists(error)) throw error
      const existing = await readFile(target)
      if (
        existing.byteLength !== content.byteLength ||
        sha256(existing) !== expectedSha256
      ) {
        throw new ArtifactStorageError(
          'artifact_storage_conflict',
          'Artifact storage key already contains different immutable bytes',
        )
      }
      return Object.freeze({ created: false })
    } finally {
      await file?.close()
    }
  }

  async read(storageKey: string): Promise<Uint8Array> {
    const target = this.resolveKey(storageKey)
    try {
      return new Uint8Array(await readFile(target))
    } catch (error) {
      if (isNotFound(error)) {
        throw new ArtifactStorageError(
          'artifact_storage_not_found',
          'Artifact bytes were not found',
        )
      }
      throw error
    }
  }

  async deleteIfPresent(storageKey: string): Promise<boolean> {
    const target = this.resolveKey(storageKey)
    try {
      await unlink(target)
      return true
    } catch (error) {
      if (isNotFound(error)) return false
      throw error
    }
  }
}

function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error
    ? String(error.code)
    : undefined
}

function isAlreadyExists(error: unknown): boolean {
  return errorCode(error) === 'EEXIST'
}

function isNotFound(error: unknown): boolean {
  return errorCode(error) === 'ENOENT'
}
