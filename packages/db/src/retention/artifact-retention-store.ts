import type {
  ArtifactRetentionStore,
  ExpiredArtifactCandidate,
} from '@devrunbook/application'
import { and, asc, eq, lte } from 'drizzle-orm'

import { getDatabase } from '../index'
import { auditEvents, generatedArtifacts, generatedRuns } from '../schema'

type Database = ReturnType<typeof getDatabase>

export class DrizzleArtifactRetentionStore implements ArtifactRetentionStore {
  constructor(private readonly database: Database = getDatabase()) {}

  listExpired(now: Date, limit: number): Promise<ExpiredArtifactCandidate[]> {
    return this.database
      .select({
        id: generatedArtifacts.id,
        workspaceId: generatedRuns.workspaceId,
        storageKey: generatedArtifacts.storageKey,
      })
      .from(generatedArtifacts)
      .innerJoin(generatedRuns, eq(generatedRuns.id, generatedArtifacts.runId))
      .where(lte(generatedArtifacts.expiresAt, now))
      .orderBy(asc(generatedArtifacts.expiresAt), asc(generatedArtifacts.id))
      .limit(limit)
  }

  finalizeDeletion(input: {
    readonly artifact: ExpiredArtifactCandidate
    readonly now: Date
  }): Promise<boolean> {
    return this.database.transaction(async (transaction) => {
      const rows = await transaction
        .delete(generatedArtifacts)
        .where(
          and(
            eq(generatedArtifacts.id, input.artifact.id),
            eq(generatedArtifacts.storageKey, input.artifact.storageKey),
            lte(generatedArtifacts.expiresAt, input.now),
          ),
        )
        .returning({ id: generatedArtifacts.id })
      if (rows.length !== 1) return false
      await transaction.insert(auditEvents).values({
        actorUserId: null,
        workspaceId: input.artifact.workspaceId,
        action: 'artifact.retention_deleted',
        resourceType: 'generated_artifact',
        resourceId: input.artifact.id,
        outcome: 'success',
        metadataJson: { renderedPromptRetained: true },
      })
      return true
    })
  }
}
