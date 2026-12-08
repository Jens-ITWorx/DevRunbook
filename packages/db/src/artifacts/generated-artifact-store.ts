import type {
  GeneratedArtifactMetadata,
  GeneratedArtifactMetadataStore,
  StoreGeneratedArtifactResult,
} from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import { and, asc, eq, sql } from 'drizzle-orm'

import { getDatabase } from '../index'
import { generatedArtifacts, generatedRuns } from '../schema'

type GeneratedArtifactRow = typeof generatedArtifacts.$inferSelect
type Database = ReturnType<typeof getDatabase>
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

function mapRow(
  row: GeneratedArtifactRow,
  workspaceId: string,
): GeneratedArtifactMetadata {
  return {
    id: row.id,
    workspaceId,
    runId: row.runId,
    artifactType: row.artifactType as GeneratedArtifactMetadata['artifactType'],
    storageKey: row.storageKey,
    filename: row.filename,
    mediaType: row.mediaType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}

function sameLogicalArtifact(
  left: GeneratedArtifactMetadata,
  right: GeneratedArtifactMetadata,
): boolean {
  return (
    left.id === right.id &&
    left.workspaceId === right.workspaceId &&
    left.runId === right.runId &&
    left.artifactType === right.artifactType &&
    left.storageKey === right.storageKey &&
    left.filename === right.filename &&
    left.mediaType === right.mediaType &&
    left.sizeBytes === right.sizeBytes &&
    left.sha256 === right.sha256
  )
}

export interface GeneratedArtifactTransaction {
  acquireIdempotencyLock(artifactId: string): Promise<void>
  findById(id: string): Promise<GeneratedArtifactMetadata | null>
  findIdByStorageKey(storageKey: string): Promise<string | null>
  runBelongsToWorkspace(runId: string, workspaceId: string): Promise<boolean>
  insert(
    artifact: GeneratedArtifactMetadata,
  ): Promise<GeneratedArtifactMetadata>
}

export interface GeneratedArtifactTransactionRunner {
  run<T>(
    work: (transaction: GeneratedArtifactTransaction) => Promise<T>,
  ): Promise<T>
}

class DrizzleGeneratedArtifactTransaction implements GeneratedArtifactTransaction {
  constructor(private readonly transaction: Transaction) {}

  async acquireIdempotencyLock(artifactId: string): Promise<void> {
    await this.transaction.execute(sql`
      select pg_advisory_xact_lock(
        hashtextextended(${`devrunbook:generated-artifact:${artifactId}`}, 0)
      )
    `)
  }

  async findById(id: string): Promise<GeneratedArtifactMetadata | null> {
    const [row] = await this.transaction
      .select({
        artifact: generatedArtifacts,
        workspaceId: generatedRuns.workspaceId,
      })
      .from(generatedArtifacts)
      .innerJoin(generatedRuns, eq(generatedArtifacts.runId, generatedRuns.id))
      .where(eq(generatedArtifacts.id, id))
      .limit(1)
    return row ? mapRow(row.artifact, row.workspaceId) : null
  }

  async findIdByStorageKey(storageKey: string): Promise<string | null> {
    const [row] = await this.transaction
      .select({ id: generatedArtifacts.id })
      .from(generatedArtifacts)
      .where(eq(generatedArtifacts.storageKey, storageKey))
      .limit(1)
    return row?.id ?? null
  }

  async runBelongsToWorkspace(
    runId: string,
    workspaceId: string,
  ): Promise<boolean> {
    const [row] = await this.transaction
      .select({ id: generatedRuns.id })
      .from(generatedRuns)
      .where(
        and(
          eq(generatedRuns.id, runId),
          eq(generatedRuns.workspaceId, workspaceId),
        ),
      )
      .limit(1)
    return Boolean(row)
  }

  async insert(
    artifact: GeneratedArtifactMetadata,
  ): Promise<GeneratedArtifactMetadata> {
    const [row] = await this.transaction
      .insert(generatedArtifacts)
      .values({
        id: artifact.id,
        runId: artifact.runId,
        artifactType: artifact.artifactType,
        storageKey: artifact.storageKey,
        filename: artifact.filename,
        mediaType: artifact.mediaType,
        sizeBytes: artifact.sizeBytes,
        sha256: artifact.sha256,
        expiresAt: artifact.expiresAt ? new Date(artifact.expiresAt) : null,
        createdAt: new Date(artifact.createdAt),
      })
      .returning()
    if (!row) throw new Error('Generated-artifact insert did not return a row')
    return mapRow(row, artifact.workspaceId)
  }
}

export class DrizzleGeneratedArtifactTransactionRunner implements GeneratedArtifactTransactionRunner {
  constructor(private readonly database: Database = getDatabase()) {}

  run<T>(
    work: (transaction: GeneratedArtifactTransaction) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction((transaction) =>
      work(new DrizzleGeneratedArtifactTransaction(transaction)),
    )
  }
}

export class DrizzleGeneratedArtifactStore implements GeneratedArtifactMetadataStore {
  constructor(
    private readonly runner: GeneratedArtifactTransactionRunner = new DrizzleGeneratedArtifactTransactionRunner(),
    private readonly database: Database = getDatabase(),
  ) {}

  createIdempotently(
    artifact: GeneratedArtifactMetadata,
  ): Promise<StoreGeneratedArtifactResult> {
    return this.runner.run(async (transaction) => {
      await transaction.acquireIdempotencyLock(artifact.id)
      const existing = await transaction.findById(artifact.id)
      if (existing) {
        if (!sameLogicalArtifact(existing, artifact)) {
          throw new DomainError(
            'generated_artifact_idempotency_conflict',
            'Artifact identifier is already associated with different immutable input',
          )
        }
        return { artifact: existing, created: false }
      }
      if (
        !(await transaction.runBelongsToWorkspace(
          artifact.runId,
          artifact.workspaceId,
        ))
      ) {
        throw new DomainError(
          'generated_artifact_run_not_found',
          'Generated run was not found in the authorized workspace',
        )
      }
      const storageOwner = await transaction.findIdByStorageKey(
        artifact.storageKey,
      )
      if (storageOwner && storageOwner !== artifact.id) {
        throw new DomainError(
          'generated_artifact_storage_key_conflict',
          'Artifact storage key is already assigned',
        )
      }
      return { artifact: await transaction.insert(artifact), created: true }
    })
  }

  async findByIdInWorkspace(
    id: string,
    workspaceId: string,
  ): Promise<GeneratedArtifactMetadata | null> {
    const [row] = await this.database
      .select({
        artifact: generatedArtifacts,
        workspaceId: generatedRuns.workspaceId,
      })
      .from(generatedArtifacts)
      .innerJoin(generatedRuns, eq(generatedArtifacts.runId, generatedRuns.id))
      .where(
        and(
          eq(generatedArtifacts.id, id),
          eq(generatedRuns.workspaceId, workspaceId),
        ),
      )
      .limit(1)
    return row ? mapRow(row.artifact, row.workspaceId) : null
  }

  async listByRunInWorkspace(
    runId: string,
    workspaceId: string,
  ): Promise<readonly GeneratedArtifactMetadata[]> {
    const rows = await this.database
      .select({
        artifact: generatedArtifacts,
        workspaceId: generatedRuns.workspaceId,
      })
      .from(generatedArtifacts)
      .innerJoin(generatedRuns, eq(generatedArtifacts.runId, generatedRuns.id))
      .where(
        and(
          eq(generatedArtifacts.runId, runId),
          eq(generatedRuns.workspaceId, workspaceId),
        ),
      )
      .orderBy(asc(generatedArtifacts.createdAt), asc(generatedArtifacts.id))
      .limit(100)
    return rows.map((row) => mapRow(row.artifact, row.workspaceId))
  }
}
