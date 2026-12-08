import type {
  CompositionDraft,
  CompositionDraftStore,
  CompositionJsonObject,
  CreateCompositionDraftStoreRequest,
  PatchCompositionDraftStoreRequest,
  PatchCompositionDraftStoreResult,
} from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import { and, eq, isNull, or } from 'drizzle-orm'
import { isDeepStrictEqual } from 'node:util'

import { getDatabase } from '../index'
import {
  compositionDrafts,
  playbooks,
  playbookVersions,
  repositories,
  repositoryProfileRevisions,
} from '../schema'

type Database = ReturnType<typeof getDatabase>
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type DraftRow = typeof compositionDrafts.$inferSelect

export interface CompositionDraftTransaction {
  referencesAreAccessible(
    workspaceId: string,
    playbookVersionId: string,
    repositoryProfileRevisionId: string | null,
  ): Promise<boolean>
  insert(request: CreateCompositionDraftStoreRequest): Promise<CompositionDraft>
  lockByIdForWorkspace(
    workspaceId: string,
    draftId: string,
  ): Promise<CompositionDraft | null>
  update(
    current: CompositionDraft,
    request: PatchCompositionDraftStoreRequest,
    updatedAt: Date,
  ): Promise<CompositionDraft>
}

export interface CompositionDraftTransactionRunner {
  run<T>(
    work: (transaction: CompositionDraftTransaction) => Promise<T>,
  ): Promise<T>
}

function isJsonObject(value: unknown): value is CompositionJsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function mapRow(row: DraftRow): CompositionDraft {
  if (
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1 ||
    !['observe', 'diagnose', 'plan', 'implement', 'verify', 'repair'].includes(
      row.autonomyLevel,
    ) ||
    !['inspect', 'plan', 'guided', 'execute', 'recovery'].includes(
      row.workMode,
    ) ||
    !['prompt', 'markdown', 'run-pack'].includes(row.outputFormat) ||
    (row.lastRenderDigest !== null &&
      !/^[a-f0-9]{64}$/u.test(row.lastRenderDigest)) ||
    !isJsonObject(row.inputJson) ||
    !isJsonObject(row.scopeOverrideJson) ||
    !isJsonObject(row.policyOverrideJson)
  ) {
    throw new Error('Stored composition draft failed integrity validation')
  }
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    playbookVersionId: row.playbookVersionId,
    repositoryProfileRevisionId: row.repositoryProfileRevisionId,
    inputs: row.inputJson,
    scopeOverrides: row.scopeOverrideJson,
    policyOverrides: row.policyOverrideJson,
    autonomyLevel: row.autonomyLevel as CompositionDraft['autonomyLevel'],
    workMode: row.workMode as CompositionDraft['workMode'],
    outputFormat: row.outputFormat as CompositionDraft['outputFormat'],
    lastRenderDigest: row.lastRenderDigest,
    revision: row.revision,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function mergedDraft(
  current: CompositionDraft,
  patch: PatchCompositionDraftStoreRequest,
): CompositionDraft {
  return {
    ...current,
    ...('repositoryProfileRevisionId' in patch
      ? {
          repositoryProfileRevisionId:
            patch.repositoryProfileRevisionId ?? null,
        }
      : {}),
    ...(patch.inputs === undefined ? {} : { inputs: patch.inputs }),
    ...(patch.scopeOverrides === undefined
      ? {}
      : { scopeOverrides: patch.scopeOverrides }),
    ...(patch.policyOverrides === undefined
      ? {}
      : { policyOverrides: patch.policyOverrides }),
    ...(patch.autonomyLevel === undefined
      ? {}
      : { autonomyLevel: patch.autonomyLevel }),
    ...(patch.workMode === undefined ? {} : { workMode: patch.workMode }),
    ...(patch.outputFormat === undefined
      ? {}
      : { outputFormat: patch.outputFormat }),
    ...('lastRenderDigest' in patch
      ? { lastRenderDigest: patch.lastRenderDigest ?? null }
      : {}),
  }
}

function sameMutableState(
  left: CompositionDraft,
  right: CompositionDraft,
): boolean {
  return isDeepStrictEqual(
    {
      repositoryProfileRevisionId: left.repositoryProfileRevisionId,
      inputs: left.inputs,
      scopeOverrides: left.scopeOverrides,
      policyOverrides: left.policyOverrides,
      autonomyLevel: left.autonomyLevel,
      workMode: left.workMode,
      outputFormat: left.outputFormat,
      lastRenderDigest: left.lastRenderDigest,
    },
    {
      repositoryProfileRevisionId: right.repositoryProfileRevisionId,
      inputs: right.inputs,
      scopeOverrides: right.scopeOverrides,
      policyOverrides: right.policyOverrides,
      autonomyLevel: right.autonomyLevel,
      workMode: right.workMode,
      outputFormat: right.outputFormat,
      lastRenderDigest: right.lastRenderDigest,
    },
  )
}

class DrizzleCompositionDraftTransaction implements CompositionDraftTransaction {
  constructor(private readonly transaction: Transaction) {}

  async referencesAreAccessible(
    workspaceId: string,
    playbookVersionId: string,
    repositoryProfileRevisionId: string | null,
  ): Promise<boolean> {
    const [playbook] = await this.transaction
      .select({ id: playbookVersions.id })
      .from(playbookVersions)
      .innerJoin(playbooks, eq(playbookVersions.playbookId, playbooks.id))
      .where(
        and(
          eq(playbookVersions.id, playbookVersionId),
          or(
            and(
              isNull(playbooks.workspaceId),
              eq(playbooks.sourceType, 'built_in'),
            ),
            eq(playbooks.workspaceId, workspaceId),
          ),
        ),
      )
      .limit(1)
    if (!playbook) return false
    if (repositoryProfileRevisionId === null) return true
    const [profile] = await this.transaction
      .select({ id: repositoryProfileRevisions.id })
      .from(repositoryProfileRevisions)
      .innerJoin(
        repositories,
        eq(repositoryProfileRevisions.repositoryId, repositories.id),
      )
      .where(
        and(
          eq(repositoryProfileRevisions.id, repositoryProfileRevisionId),
          eq(repositories.workspaceId, workspaceId),
        ),
      )
      .limit(1)
    return Boolean(profile)
  }

  async insert(
    request: CreateCompositionDraftStoreRequest,
  ): Promise<CompositionDraft> {
    const [row] = await this.transaction
      .insert(compositionDrafts)
      .values({
        workspaceId: request.workspaceId,
        playbookVersionId: request.playbookVersionId,
        repositoryProfileRevisionId: request.repositoryProfileRevisionId,
        inputJson: request.inputs,
        scopeOverrideJson: request.scopeOverrides,
        policyOverrideJson: request.policyOverrides,
        autonomyLevel: request.autonomyLevel,
        workMode: request.workMode,
        outputFormat: request.outputFormat,
        lastRenderDigest: request.lastRenderDigest,
        revision: 1,
        createdBy: request.createdBy,
      })
      .returning()
    if (!row) throw new Error('Composition draft insert did not return a row')
    return mapRow(row)
  }

  async lockByIdForWorkspace(
    workspaceId: string,
    draftId: string,
  ): Promise<CompositionDraft | null> {
    const [row] = await this.transaction
      .select()
      .from(compositionDrafts)
      .where(
        and(
          eq(compositionDrafts.workspaceId, workspaceId),
          eq(compositionDrafts.id, draftId),
        ),
      )
      .limit(1)
      .for('update')
    return row ? mapRow(row) : null
  }

  async update(
    current: CompositionDraft,
    request: PatchCompositionDraftStoreRequest,
    updatedAt: Date,
  ): Promise<CompositionDraft> {
    const merged = mergedDraft(current, request)
    const [row] = await this.transaction
      .update(compositionDrafts)
      .set({
        repositoryProfileRevisionId: merged.repositoryProfileRevisionId,
        inputJson: merged.inputs,
        scopeOverrideJson: merged.scopeOverrides,
        policyOverrideJson: merged.policyOverrides,
        autonomyLevel: merged.autonomyLevel,
        workMode: merged.workMode,
        outputFormat: merged.outputFormat,
        lastRenderDigest: merged.lastRenderDigest,
        revision: current.revision + 1,
        updatedAt,
      })
      .where(
        and(
          eq(compositionDrafts.workspaceId, current.workspaceId),
          eq(compositionDrafts.id, current.id),
          eq(compositionDrafts.revision, current.revision),
        ),
      )
      .returning()
    if (!row)
      throw new Error('Locked composition draft update lost its CAS revision')
    return mapRow(row)
  }
}

export class DrizzleCompositionDraftTransactionRunner implements CompositionDraftTransactionRunner {
  constructor(private readonly database: Database = getDatabase()) {}

  run<T>(
    work: (transaction: CompositionDraftTransaction) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction((transaction) =>
      work(new DrizzleCompositionDraftTransaction(transaction)),
    )
  }
}

export class DrizzleCompositionDraftStore implements CompositionDraftStore {
  constructor(
    private readonly database: Database = getDatabase(),
    private readonly runner: CompositionDraftTransactionRunner = new DrizzleCompositionDraftTransactionRunner(
      database,
    ),
    private readonly now: () => Date = () => new Date(),
  ) {}

  create(
    request: CreateCompositionDraftStoreRequest,
  ): Promise<CompositionDraft | null> {
    return this.runner.run(async (transaction) => {
      const accessible = await transaction.referencesAreAccessible(
        request.workspaceId,
        request.playbookVersionId,
        request.repositoryProfileRevisionId,
      )
      return accessible ? transaction.insert(request) : null
    })
  }

  async findByIdForWorkspace(
    workspaceId: string,
    draftId: string,
  ): Promise<CompositionDraft | null> {
    const [row] = await this.database
      .select()
      .from(compositionDrafts)
      .where(
        and(
          eq(compositionDrafts.workspaceId, workspaceId),
          eq(compositionDrafts.id, draftId),
        ),
      )
      .limit(1)
    return row ? mapRow(row) : null
  }

  patchWithRevision(
    request: PatchCompositionDraftStoreRequest,
  ): Promise<PatchCompositionDraftStoreResult | null> {
    return this.runner.run(async (transaction) => {
      const current = await transaction.lockByIdForWorkspace(
        request.workspaceId,
        request.draftId,
      )
      if (!current) return null
      if (current.revision !== request.expectedRevision) {
        throw new DomainError(
          'composition_draft_conflict',
          'Composition draft changed since it was read',
          {
            currentRevision: current.revision,
            currentEtag: `"draft:${current.revision}"`,
            recovery: 'reload-and-review',
          },
        )
      }
      const candidate = mergedDraft(current, request)
      if (sameMutableState(current, candidate)) {
        return { draft: current, changed: false }
      }
      const referencesAccessible = await transaction.referencesAreAccessible(
        request.workspaceId,
        current.playbookVersionId,
        candidate.repositoryProfileRevisionId,
      )
      if (!referencesAccessible) return null
      return {
        draft: await transaction.update(current, request, this.now()),
        changed: true,
      }
    })
  }
}
