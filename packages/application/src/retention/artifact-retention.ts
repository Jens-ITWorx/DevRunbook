export interface ExpiredArtifactCandidate {
  readonly id: string
  readonly workspaceId: string
  readonly storageKey: string
}

export interface ArtifactRetentionStore {
  listExpired(
    now: Date,
    limit: number,
  ): Promise<readonly ExpiredArtifactCandidate[]>
  finalizeDeletion(input: {
    readonly artifact: ExpiredArtifactCandidate
    readonly now: Date
  }): Promise<boolean>
}

export interface ArtifactRetentionStorage {
  deleteIfPresent(storageKey: string): Promise<boolean>
}

export async function enforceArtifactRetention(input: {
  readonly store: ArtifactRetentionStore
  readonly storage: ArtifactRetentionStorage
  readonly now?: Date
  readonly limit?: number
}) {
  const now = input.now ?? new Date()
  const limit = input.limit ?? 500
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5_000) {
    throw new Error('Artifact retention batch limit must be between 1 and 5000')
  }
  const candidates = await input.store.listExpired(now, limit)
  let deleted = 0
  let missing = 0
  for (const artifact of candidates) {
    const removed = await input.storage.deleteIfPresent(artifact.storageKey)
    if (removed) deleted += 1
    else missing += 1
    await input.store.finalizeDeletion({ artifact, now })
  }
  return Object.freeze({ scanned: candidates.length, deleted, missing })
}
