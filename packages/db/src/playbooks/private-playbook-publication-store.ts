import type {
  CurrentEvaluationContext,
  PrivatePlaybookPublicationCandidate,
  PrivatePlaybookPublicationStore,
  StaticEvaluationCase,
  StaticEvaluationResult,
} from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import { and, asc, desc, eq, isNotNull, isNull } from 'drizzle-orm'

import { getDatabase } from '../index'
import {
  auditEvents,
  evaluationCases,
  evaluationResults,
  playbookPackageFiles,
  playbookReviewAttestations,
  playbooks,
  playbookVersions,
} from '../schema'
import { DrizzlePrivatePlaybookDraftStore } from './private-playbook-draft-store'

type Database = ReturnType<typeof getDatabase>
type EvaluationCaseRow = typeof evaluationCases.$inferSelect
type EvaluationResultRow = typeof evaluationResults.$inferSelect

const digestPattern = /^[0-9a-f]{64}$/u

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function sameIdentity(
  left: {
    readonly id: string
    readonly version: string
    readonly digest: string
  },
  right: {
    readonly id: string
    readonly version: string
    readonly digest: string
  },
): boolean {
  return (
    left.id === right.id &&
    left.version === right.version &&
    left.digest === right.digest
  )
}

function completeCase(row: EvaluationCaseRow): row is EvaluationCaseRow & {
  caseVersion: string
  targetDigest: string
  fixtureId: string
  fixtureDigest: string
  environmentDigest: string
} {
  return (
    typeof row.caseVersion === 'string' &&
    typeof row.targetDigest === 'string' &&
    typeof row.fixtureId === 'string' &&
    typeof row.fixtureDigest === 'string' &&
    typeof row.environmentDigest === 'string'
  )
}

function persistedStaticResult(
  row: EvaluationResultRow,
  evaluationCase: EvaluationCaseRow,
  currentTarget: StaticEvaluationResult['target'],
): StaticEvaluationResult | null {
  if (!completeCase(evaluationCase)) return null
  const value = object(row.resultJson)
  const target = object(value?.target)
  const fixture = object(value?.fixture)
  if (
    (value?.status !== 'passed' && value?.status !== 'failed') ||
    value.status !== row.status ||
    value.caseId !== evaluationCase.logicalCaseId ||
    value.caseVersion !== evaluationCase.caseVersion ||
    !Array.isArray(value.checks) ||
    typeof value.evaluatedAt !== 'string' ||
    typeof value.renderedPromptDigest !== 'string' ||
    !object(value.dimensions) ||
    typeof target?.id !== 'string' ||
    typeof target.version !== 'string' ||
    typeof target.digest !== 'string' ||
    typeof fixture?.id !== 'string' ||
    typeof fixture.version !== 'string' ||
    typeof fixture.digest !== 'string' ||
    typeof fixture.environmentDigest !== 'string'
  ) {
    return null
  }
  const result = value as unknown as StaticEvaluationResult
  if (
    !sameIdentity(result.target, currentTarget) ||
    result.target.digest !== row.targetDigest ||
    result.target.digest !== evaluationCase.targetDigest ||
    result.fixture.id !== evaluationCase.fixtureId ||
    result.fixture.version !== evaluationCase.fixtureVersion ||
    result.fixture.digest !== row.fixtureDigest ||
    result.fixture.digest !== evaluationCase.fixtureDigest ||
    result.fixture.environmentDigest !== row.environmentDigest ||
    result.fixture.environmentDigest !== evaluationCase.environmentDigest
  ) {
    return null
  }
  return result
}

function isUniqueViolation(error: unknown): boolean {
  let current = error
  const seen = new Set<unknown>()
  while (
    typeof current === 'object' &&
    current !== null &&
    !seen.has(current)
  ) {
    if ('code' in current && current.code === '23505') return true
    seen.add(current)
    current = 'cause' in current ? current.cause : null
  }
  return false
}

function conflict(message: string, error?: unknown): never {
  throw new DomainError(
    'private_playbook_publish_conflict',
    message,
    error instanceof Error ? { cause: error.name } : undefined,
  )
}

export interface PrivatePlaybookReviewAttestation {
  readonly workspaceId: string
  readonly versionId: string
  readonly reviewedBy: string
  readonly attestedDigest: string
  readonly schemaAndSemanticValidationPassed: boolean
  readonly blockingLintFindingCount: number
  readonly limitationsDocumented: boolean
  readonly unresolvedSafetyRegression: boolean
  readonly review: Readonly<Record<string, unknown>>
  readonly reviewedAt: Date
}

export interface PrivatePlaybookEvaluationStore {
  attestReview(attestation: PrivatePlaybookReviewAttestation): Promise<boolean>
  upsertStaticCase(request: {
    readonly workspaceId: string
    readonly versionId: string
    readonly evaluationCase: StaticEvaluationCase
    readonly caseDigest: string
    readonly now: Date
  }): Promise<string | null>
  appendStaticResult(request: {
    readonly workspaceId: string
    readonly versionId: string
    readonly logicalCaseId: string
    readonly fixtureVersion: string
    readonly result: StaticEvaluationResult
    readonly environment: Readonly<Record<string, unknown>>
    readonly executedBy: string
    readonly now: Date
  }): Promise<string | null>
}

export class DrizzlePrivatePlaybookPublicationStore
  implements PrivatePlaybookPublicationStore, PrivatePlaybookEvaluationStore
{
  private readonly drafts: DrizzlePrivatePlaybookDraftStore

  constructor(private readonly database: Database = getDatabase()) {
    this.drafts = new DrizzlePrivatePlaybookDraftStore(database)
  }

  async findPublicationCandidate(
    workspaceId: string,
    versionId: string,
  ): Promise<PrivatePlaybookPublicationCandidate | null> {
    const draft = await this.drafts.findVersionForWorkspace(
      workspaceId,
      versionId,
    )
    if (!draft) return null

    const [review] = await this.database
      .select()
      .from(playbookReviewAttestations)
      .where(
        and(
          eq(playbookReviewAttestations.playbookVersionId, versionId),
          eq(playbookReviewAttestations.attestedDigest, draft.draftDigest),
        ),
      )
      .orderBy(desc(playbookReviewAttestations.reviewedAt))
      .limit(1)
    const cases = await this.database
      .select()
      .from(evaluationCases)
      .where(
        and(
          eq(evaluationCases.playbookVersionId, versionId),
          eq(evaluationCases.targetDigest, draft.draftDigest),
          isNotNull(evaluationCases.caseVersion),
          isNotNull(evaluationCases.fixtureId),
          isNotNull(evaluationCases.fixtureDigest),
          isNotNull(evaluationCases.environmentDigest),
        ),
      )
      .orderBy(asc(evaluationCases.logicalCaseId))
    const completeCases = cases.filter(completeCase)
    const resultRows = await this.database
      .select({ evaluationCase: evaluationCases, result: evaluationResults })
      .from(evaluationResults)
      .innerJoin(
        evaluationCases,
        eq(evaluationResults.evaluationCaseId, evaluationCases.id),
      )
      .where(
        and(
          eq(evaluationCases.playbookVersionId, versionId),
          eq(evaluationResults.targetDigest, draft.draftDigest),
        ),
      )
      .orderBy(desc(evaluationResults.executedAt), desc(evaluationResults.id))

    const target = {
      id: draft.logicalId,
      version: draft.semanticVersion,
      digest: draft.draftDigest,
    }
    const latestByCase = new Map<string, StaticEvaluationResult>()
    const seenCases = new Set<string>()
    for (const row of resultRows) {
      if (seenCases.has(row.evaluationCase.logicalCaseId)) continue
      seenCases.add(row.evaluationCase.logicalCaseId)
      const result = persistedStaticResult(
        row.result,
        row.evaluationCase,
        target,
      )
      if (result) latestByCase.set(row.evaluationCase.logicalCaseId, result)
    }
    const primaryCase = completeCases[0]
    const currentEvaluationContext: CurrentEvaluationContext = {
      target,
      fixture: primaryCase
        ? {
            id: primaryCase.fixtureId,
            version: primaryCase.fixtureVersion,
            digest: primaryCase.fixtureDigest,
            environmentDigest: primaryCase.environmentDigest,
          }
        : { id: '', version: '', digest: '', environmentDigest: '' },
    }

    return {
      draft,
      evidence: {
        schemaAndSemanticValidationPassed:
          review?.schemaAndSemanticValidationPassed ?? false,
        blockingLintFindingCount:
          review?.blockingLintFindingCount ?? Number.MAX_SAFE_INTEGER,
        humanEditorialReviewCompleted: review !== undefined,
        limitationsDocumented: review?.limitationsDocumented ?? false,
        evaluationResults: [...latestByCase.values()],
        currentEvaluationContext,
        unresolvedSafetyRegression: review?.unresolvedSafetyRegression ?? true,
        realWorldRunCount: 0,
        realWorldFailureCount: 0,
        unaddressedSevereIncidentCount: 0,
      },
      policy: {
        requiredEvaluationCaseIds:
          completeCases.length === 0
            ? ['__required_static_evaluation__']
            : completeCases.map((item) => item.logicalCaseId),
        minimumRealWorldRuns: Number.MAX_SAFE_INTEGER,
        maximumFailureRate: 0,
        maximumEvidenceAgeDays: 0,
      },
    }
  }

  async publishDraft(
    request: Parameters<PrivatePlaybookPublicationStore['publishDraft']>[0],
  ) {
    let changed: boolean
    try {
      changed = await this.database.transaction(
        async (transaction) => {
          const [row] = await transaction
            .select({ version: playbookVersions, playbook: playbooks })
            .from(playbooks)
            .innerJoin(
              playbookVersions,
              eq(playbookVersions.playbookId, playbooks.id),
            )
            .where(
              and(
                eq(playbooks.workspaceId, request.workspaceId),
                eq(playbooks.sourceType, 'private'),
                eq(playbookVersions.id, request.versionId),
              ),
            )
            .for('update')
            .limit(1)
          if (!row) return false
          if (row.version.publishedAt) {
            conflict('Published playbook versions are immutable.')
          }
          if (
            row.version.draftRevision !== request.expectedRevision ||
            row.version.draftDigest !== request.expectedDigest
          ) {
            conflict('The private playbook draft changed before publication.')
          }

          const [review] = await transaction
            .select()
            .from(playbookReviewAttestations)
            .where(
              and(
                eq(
                  playbookReviewAttestations.playbookVersionId,
                  request.versionId,
                ),
                eq(
                  playbookReviewAttestations.attestedDigest,
                  request.expectedDigest,
                ),
              ),
            )
            .orderBy(desc(playbookReviewAttestations.reviewedAt))
            .limit(1)
          if (
            !review?.schemaAndSemanticValidationPassed ||
            review.blockingLintFindingCount !== 0 ||
            !review.limitationsDocumented
          ) {
            conflict('Current review evidence is required for publication.')
          }

          if (request.lifecycle === 'validated') {
            if (review.unresolvedSafetyRegression) {
              conflict('An unresolved safety regression blocks validation.')
            }
            const cases = (
              await transaction
                .select()
                .from(evaluationCases)
                .where(
                  and(
                    eq(evaluationCases.playbookVersionId, request.versionId),
                    eq(evaluationCases.targetDigest, request.expectedDigest),
                    isNotNull(evaluationCases.caseVersion),
                    isNotNull(evaluationCases.fixtureId),
                    isNotNull(evaluationCases.fixtureDigest),
                    isNotNull(evaluationCases.environmentDigest),
                  ),
                )
            ).filter(completeCase)
            if (cases.length === 0) {
              conflict(
                'Current passing static evaluation evidence is required.',
              )
            }
            const results = await transaction
              .select({
                evaluationCase: evaluationCases,
                result: evaluationResults,
              })
              .from(evaluationResults)
              .innerJoin(
                evaluationCases,
                eq(evaluationResults.evaluationCaseId, evaluationCases.id),
              )
              .where(eq(evaluationCases.playbookVersionId, request.versionId))
              .orderBy(
                desc(evaluationResults.executedAt),
                desc(evaluationResults.id),
              )
            const target = {
              id: row.playbook.logicalId,
              version: row.version.semanticVersion,
              digest: row.version.draftDigest,
            }
            const latest = new Map<string, StaticEvaluationResult | null>()
            for (const resultRow of results) {
              const caseId = resultRow.evaluationCase.logicalCaseId
              if (latest.has(caseId)) continue
              latest.set(
                caseId,
                persistedStaticResult(
                  resultRow.result,
                  resultRow.evaluationCase,
                  target,
                ),
              )
            }
            if (
              cases.some(
                (evaluationCase) =>
                  latest.get(evaluationCase.logicalCaseId)?.status !== 'passed',
              )
            ) {
              conflict('Every required static evaluation must currently pass.')
            }
          }

          const [published] = await transaction
            .update(playbookVersions)
            .set({ lifecycle: request.lifecycle, publishedAt: request.now })
            .where(
              and(
                eq(playbookVersions.id, request.versionId),
                eq(playbookVersions.draftRevision, request.expectedRevision),
                eq(playbookVersions.draftDigest, request.expectedDigest),
                isNull(playbookVersions.publishedAt),
              ),
            )
            .returning({ id: playbookVersions.id })
          if (!published) {
            conflict('The private playbook draft changed before publication.')
          }
          await transaction.insert(auditEvents).values({
            occurredAt: request.now,
            actorUserId: request.publishedBy,
            workspaceId: request.workspaceId,
            action: 'private_playbook.version_published',
            resourceType: 'playbook_version',
            resourceId: request.versionId,
            outcome: 'success',
            metadataJson: {
              playbookId: row.playbook.id,
              semanticVersion: row.version.semanticVersion,
              lifecycle: request.lifecycle,
              contentDigest: request.expectedDigest,
              draftRevision: request.expectedRevision,
            },
          })
          return true
        },
        { isolationLevel: 'serializable' },
      )
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === '40001'
      ) {
        conflict('Publication evidence changed concurrently.', error)
      }
      throw error
    }
    return changed
      ? this.drafts.findVersionForWorkspace(
          request.workspaceId,
          request.versionId,
        )
      : null
  }

  async createNextDraft(
    request: Parameters<PrivatePlaybookPublicationStore['createNextDraft']>[0],
  ) {
    let newVersionId: string | null = null
    try {
      await this.database.transaction(async (transaction) => {
        const [source] = await transaction
          .select({ version: playbookVersions, playbook: playbooks })
          .from(playbooks)
          .innerJoin(
            playbookVersions,
            eq(playbookVersions.playbookId, playbooks.id),
          )
          .where(
            and(
              eq(playbooks.workspaceId, request.workspaceId),
              eq(playbooks.sourceType, 'private'),
              eq(playbookVersions.id, request.sourceVersionId),
            ),
          )
          .for('update')
          .limit(1)
        if (!source) return
        if (!source.version.publishedAt) {
          conflict('Only a published private version can be cloned.')
        }
        const [version] = await transaction
          .insert(playbookVersions)
          .values({
            playbookId: source.playbook.id,
            semanticVersion: request.semanticVersion,
            lifecycle: 'draft',
            packageApiVersion: source.version.packageApiVersion,
            title: source.version.title,
            summary: source.version.summary,
            category: source.version.category,
            riskTier: source.version.riskTier,
            packageJson: source.version.packageJson,
            templateText: source.version.templateText,
            contentDigest: source.version.contentDigest,
            draftRevision: 1,
            draftDigest: source.version.draftDigest,
            draftValidationJson: source.version.draftValidationJson,
            searchDocument: source.version.searchDocument,
            supersedesVersionId: source.version.id,
            createdBy: request.createdBy,
            createdAt: request.now,
          })
          .returning({ id: playbookVersions.id })
        newVersionId = version!.id
        const files = await transaction
          .select()
          .from(playbookPackageFiles)
          .where(eq(playbookPackageFiles.playbookVersionId, source.version.id))
          .orderBy(asc(playbookPackageFiles.path))
        if (files.length > 0) {
          await transaction.insert(playbookPackageFiles).values(
            files.map((file) => ({
              playbookVersionId: version!.id,
              path: file.path,
              role: file.role,
              content: file.content,
              sizeBytes: file.sizeBytes,
              sha256: file.sha256,
              createdAt: request.now,
            })),
          )
        }
        await transaction.insert(auditEvents).values({
          occurredAt: request.now,
          actorUserId: request.createdBy,
          workspaceId: request.workspaceId,
          action: 'private_playbook.next_draft_created',
          resourceType: 'playbook_version',
          resourceId: version!.id,
          outcome: 'success',
          metadataJson: {
            playbookId: source.playbook.id,
            sourceVersionId: source.version.id,
            sourceDigest: source.version.draftDigest,
            semanticVersion: request.semanticVersion,
          },
        })
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        conflict(
          'A private playbook version with this Semantic Version exists.',
          error,
        )
      }
      throw error
    }
    return newVersionId
      ? this.drafts.findVersionForWorkspace(request.workspaceId, newVersionId)
      : null
  }

  async attestReview(
    attestation: PrivatePlaybookReviewAttestation,
  ): Promise<boolean> {
    if (
      !digestPattern.test(attestation.attestedDigest) ||
      !Number.isSafeInteger(attestation.blockingLintFindingCount) ||
      attestation.blockingLintFindingCount < 0
    ) {
      throw new DomainError(
        'private_playbook_review_invalid',
        'Review evidence is invalid',
      )
    }
    const [version] = await this.database
      .select({ id: playbookVersions.id })
      .from(playbooks)
      .innerJoin(
        playbookVersions,
        eq(playbookVersions.playbookId, playbooks.id),
      )
      .where(
        and(
          eq(playbooks.workspaceId, attestation.workspaceId),
          eq(playbooks.sourceType, 'private'),
          eq(playbookVersions.id, attestation.versionId),
          eq(playbookVersions.draftDigest, attestation.attestedDigest),
          isNull(playbookVersions.publishedAt),
        ),
      )
      .limit(1)
    if (!version) return false
    await this.database.insert(playbookReviewAttestations).values({
      playbookVersionId: attestation.versionId,
      reviewedBy: attestation.reviewedBy,
      attestedDigest: attestation.attestedDigest,
      schemaAndSemanticValidationPassed:
        attestation.schemaAndSemanticValidationPassed,
      blockingLintFindingCount: attestation.blockingLintFindingCount,
      limitationsDocumented: attestation.limitationsDocumented,
      unresolvedSafetyRegression: attestation.unresolvedSafetyRegression,
      reviewJson: attestation.review,
      reviewedAt: attestation.reviewedAt,
    })
    return true
  }

  async upsertStaticCase(
    request: Parameters<PrivatePlaybookEvaluationStore['upsertStaticCase']>[0],
  ) {
    const value = request.evaluationCase
    if (
      !digestPattern.test(request.caseDigest) ||
      !digestPattern.test(value.target.digest) ||
      !digestPattern.test(value.fixture.digest) ||
      !digestPattern.test(value.fixture.environmentDigest)
    ) {
      throw new DomainError(
        'private_playbook_evaluation_invalid',
        'Evaluation digests are invalid',
      )
    }
    const draft = await this.drafts.findVersionForWorkspace(
      request.workspaceId,
      request.versionId,
    )
    if (!draft || draft.publishedAt) return null
    if (
      value.target.id !== draft.logicalId ||
      value.target.version !== draft.semanticVersion ||
      value.target.digest !== draft.draftDigest
    ) {
      throw new DomainError(
        'private_playbook_evaluation_stale',
        'Evaluation case target is stale',
      )
    }
    const existing = await this.database
      .select()
      .from(evaluationCases)
      .where(eq(evaluationCases.playbookVersionId, request.versionId))
    const incompatibleFixture = existing
      .filter(completeCase)
      .some(
        (item) =>
          item.fixtureId !== value.fixture.id ||
          item.fixtureVersion !== value.fixture.version ||
          item.fixtureDigest !== value.fixture.digest ||
          item.environmentDigest !== value.fixture.environmentDigest,
      )
    if (incompatibleFixture) {
      throw new DomainError(
        'private_playbook_evaluation_fixture_conflict',
        'All required static cases for a version must share one exact fixture and environment binding',
      )
    }
    const [row] = await this.database
      .insert(evaluationCases)
      .values({
        playbookVersionId: request.versionId,
        logicalCaseId: value.id,
        caseVersion: value.version,
        fixtureVersion: value.fixture.version,
        targetDigest: value.target.digest,
        fixtureId: value.fixture.id,
        fixtureDigest: value.fixture.digest,
        environmentDigest: value.fixture.environmentDigest,
        caseJson: value,
        caseDigest: request.caseDigest,
        createdAt: request.now,
      })
      .onConflictDoUpdate({
        target: [
          evaluationCases.playbookVersionId,
          evaluationCases.logicalCaseId,
          evaluationCases.fixtureVersion,
        ],
        set: {
          caseVersion: value.version,
          targetDigest: value.target.digest,
          fixtureId: value.fixture.id,
          fixtureDigest: value.fixture.digest,
          environmentDigest: value.fixture.environmentDigest,
          caseJson: value,
          caseDigest: request.caseDigest,
          createdAt: request.now,
        },
      })
      .returning({ id: evaluationCases.id })
    return row!.id
  }

  async appendStaticResult(
    request: Parameters<
      PrivatePlaybookEvaluationStore['appendStaticResult']
    >[0],
  ) {
    const [row] = await this.database
      .select({
        evaluationCase: evaluationCases,
        version: playbookVersions,
        playbook: playbooks,
      })
      .from(playbooks)
      .innerJoin(
        playbookVersions,
        eq(playbookVersions.playbookId, playbooks.id),
      )
      .innerJoin(
        evaluationCases,
        eq(evaluationCases.playbookVersionId, playbookVersions.id),
      )
      .where(
        and(
          eq(playbooks.workspaceId, request.workspaceId),
          eq(playbooks.sourceType, 'private'),
          eq(playbookVersions.id, request.versionId),
          isNull(playbookVersions.publishedAt),
          eq(evaluationCases.logicalCaseId, request.logicalCaseId),
          eq(evaluationCases.fixtureVersion, request.fixtureVersion),
        ),
      )
      .limit(1)
    if (!row || !completeCase(row.evaluationCase)) return null
    const currentTarget = {
      id: row.playbook.logicalId,
      version: row.version.semanticVersion,
      digest: row.version.draftDigest,
    }
    if (
      !sameIdentity(request.result.target, currentTarget) ||
      request.result.caseId !== row.evaluationCase.logicalCaseId ||
      request.result.caseVersion !== row.evaluationCase.caseVersion ||
      request.result.fixture.id !== row.evaluationCase.fixtureId ||
      request.result.fixture.version !== row.evaluationCase.fixtureVersion ||
      request.result.fixture.digest !== row.evaluationCase.fixtureDigest ||
      request.result.fixture.environmentDigest !==
        row.evaluationCase.environmentDigest
    ) {
      throw new DomainError(
        'private_playbook_evaluation_stale',
        'Evaluation result binding is stale',
      )
    }
    const [inserted] = await this.database
      .insert(evaluationResults)
      .values({
        evaluationCaseId: row.evaluationCase.id,
        environmentJson: request.environment,
        targetDigest: request.result.target.digest,
        fixtureDigest: request.result.fixture.digest,
        environmentDigest: request.result.fixture.environmentDigest,
        resultJson: request.result,
        status: request.result.status,
        dimensionScoresJson: request.result.dimensions,
        executedBy: request.executedBy,
        executedAt: request.now,
      })
      .returning({ id: evaluationResults.id })
    return inserted!.id
  }
}
