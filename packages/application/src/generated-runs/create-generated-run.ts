import { createHash } from 'node:crypto'
import { DomainError } from '@devrunbook/domain'
import { isDeepStrictEqual } from 'node:util'

export type ImmutableJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly ImmutableJsonValue[]
  | ImmutableJsonObject

export interface ImmutableJsonObject {
  readonly [key: string]: ImmutableJsonValue
}

export interface GeneratedRunLintFinding {
  readonly ruleId: string
  readonly severity: 'info' | 'warning' | 'error'
  readonly message: string
  readonly source: string
  readonly controlPath?: string | null
}

export interface GeneratedRunLintResult {
  readonly exportReadiness: 'ready' | 'warning' | 'blocked'
  readonly findings: readonly GeneratedRunLintFinding[]
}

export interface GeneratedRunSnapshots {
  readonly playbook: ImmutableJsonObject
  readonly repositoryProfile: ImmutableJsonObject | null
  readonly normalizedInput: ImmutableJsonObject
  readonly policy: ImmutableJsonObject
  readonly provenance: readonly ImmutableJsonValue[]
}

export interface CreateGeneratedRunRequest {
  readonly workspaceId: string
  readonly generatedBy: string
  readonly sourceDraftId?: string | null
  readonly playbookVersionId: string
  readonly snapshots: GeneratedRunSnapshots
  readonly lint: GeneratedRunLintResult
  readonly renderedPrompt: string
  readonly renderDigest: string
  readonly idempotencyKey: string
}

export interface GeneratedRun {
  readonly id: string
  readonly workspaceId: string
  readonly generatedBy: string
  readonly sourceDraftId: string | null
  readonly playbookVersionId: string
  readonly snapshots: GeneratedRunSnapshots
  readonly lint: GeneratedRunLintResult
  readonly renderedPrompt: string
  readonly renderDigest: string
  readonly idempotencyKey: string
  readonly generatedAt: string
}

export interface StoreGeneratedRunResult {
  readonly run: GeneratedRun
  readonly created: boolean
}

/**
 * Implementations must atomically create by (workspaceId, idempotencyKey), or
 * return the existing byte-for-byte logical run. Reusing a key for different
 * input must fail with a generated_run_idempotency_conflict DomainError.
 */
export interface GeneratedRunStore {
  createIdempotently(run: GeneratedRun): Promise<StoreGeneratedRunResult>
}

export interface GeneratedRunCreationDependencies {
  readonly store: GeneratedRunStore
  readonly nextId: () => string
  readonly now: () => Date
}

function immutableJson(value: ImmutableJsonValue): ImmutableJsonValue {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => immutableJson(item)))
  }
  if (value !== null && typeof value === 'object') {
    return Object.freeze(
      Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, immutableJson(item)]),
      ),
    )
  }
  return value
}

function immutableJsonObject(value: ImmutableJsonObject): ImmutableJsonObject {
  return immutableJson(value) as ImmutableJsonObject
}

function immutableJsonArray(
  value: readonly ImmutableJsonValue[],
): readonly ImmutableJsonValue[] {
  return immutableJson(value) as readonly ImmutableJsonValue[]
}

function immutableLintResult(
  lint: GeneratedRunLintResult,
): GeneratedRunLintResult {
  return Object.freeze({
    exportReadiness: lint.exportReadiness,
    findings: Object.freeze(
      lint.findings.map((finding) =>
        Object.freeze({
          ruleId: finding.ruleId,
          severity: finding.severity,
          message: finding.message,
          source: finding.source,
          ...(finding.controlPath === undefined
            ? {}
            : { controlPath: finding.controlPath }),
        }),
      ),
    ),
  })
}

function immutableSnapshots(
  snapshots: GeneratedRunSnapshots,
): GeneratedRunSnapshots {
  return Object.freeze({
    playbook: immutableJsonObject(snapshots.playbook),
    repositoryProfile:
      snapshots.repositoryProfile === null
        ? null
        : immutableJsonObject(snapshots.repositoryProfile),
    normalizedInput: immutableJsonObject(snapshots.normalizedInput),
    policy: immutableJsonObject(snapshots.policy),
    provenance: immutableJsonArray(snapshots.provenance),
  })
}

function immutableRun(run: GeneratedRun): GeneratedRun {
  return Object.freeze({
    ...run,
    snapshots: immutableSnapshots(run.snapshots),
    lint: immutableLintResult(run.lint),
  })
}

export function computeRenderDigest(renderedPrompt: string): string {
  return createHash('sha256').update(renderedPrompt, 'utf8').digest('hex')
}

function assertFinalGenerationAllowed(lint: GeneratedRunLintResult): void {
  const blockingFindings = lint.findings.filter(
    (finding) => finding.severity === 'error',
  )
  if (lint.exportReadiness === 'blocked' || blockingFindings.length > 0) {
    throw new DomainError(
      'generated_run_lint_blocked',
      'An immutable generated task cannot be created while prompt lint is blocked',
      {
        exportReadiness: lint.exportReadiness,
        blockingRuleIds: blockingFindings.map((finding) => finding.ruleId),
      },
    )
  }
}

function assertIdempotencyKey(idempotencyKey: string): void {
  if (
    idempotencyKey.length === 0 ||
    idempotencyKey.length > 255 ||
    idempotencyKey.trim() !== idempotencyKey
  ) {
    throw new DomainError(
      'generated_run_idempotency_key_invalid',
      'Idempotency key must contain 1 to 255 characters without surrounding whitespace',
    )
  }
}

function assertStoredRunMatches(
  request: CreateGeneratedRunRequest,
  stored: GeneratedRun,
): void {
  if (
    stored.workspaceId !== request.workspaceId ||
    stored.generatedBy !== request.generatedBy ||
    stored.sourceDraftId !== (request.sourceDraftId ?? null) ||
    stored.playbookVersionId !== request.playbookVersionId ||
    stored.idempotencyKey !== request.idempotencyKey ||
    stored.renderDigest !== request.renderDigest ||
    stored.renderedPrompt !== request.renderedPrompt ||
    !isDeepStrictEqual(stored.snapshots, request.snapshots) ||
    !isDeepStrictEqual(stored.lint, request.lint)
  ) {
    throw new DomainError(
      'generated_run_store_invariant_failed',
      'Generated-run store returned a record that does not match the creation request',
    )
  }
}

export async function createGeneratedRun(
  dependencies: GeneratedRunCreationDependencies,
  request: CreateGeneratedRunRequest,
): Promise<StoreGeneratedRunResult> {
  assertIdempotencyKey(request.idempotencyKey)
  assertFinalGenerationAllowed(request.lint)

  const computedDigest = computeRenderDigest(request.renderedPrompt)
  if (computedDigest !== request.renderDigest) {
    throw new DomainError(
      'generated_run_render_digest_mismatch',
      'Rendered prompt does not match its declared SHA-256 digest',
      { declared: request.renderDigest, computed: computedDigest },
    )
  }

  const candidate = immutableRun({
    id: dependencies.nextId(),
    workspaceId: request.workspaceId,
    generatedBy: request.generatedBy,
    sourceDraftId: request.sourceDraftId ?? null,
    playbookVersionId: request.playbookVersionId,
    snapshots: request.snapshots,
    lint: request.lint,
    renderedPrompt: request.renderedPrompt,
    renderDigest: computedDigest,
    idempotencyKey: request.idempotencyKey,
    generatedAt: dependencies.now().toISOString(),
  })

  const result = await dependencies.store.createIdempotently(candidate)
  assertStoredRunMatches(request, result.run)
  return Object.freeze({
    run: immutableRun(result.run),
    created: result.created,
  })
}
