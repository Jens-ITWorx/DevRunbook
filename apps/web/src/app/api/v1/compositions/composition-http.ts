import type {
  ActorContext,
  AuthoritativeCompositionResult,
  GeneratedRun,
  GeneratedRunHistoryQuery,
  GeneratedRunPage,
  GeneratedArtifactMetadata,
  StoreGeneratedRunResult,
} from '@devrunbook/application'

import { handleAuthRequest } from '../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../server/authenticated-workspace-context'
import type { AuthoritativeCompositionHttpRequest } from '../../../../server/authoritative-compositions'
import { parseCompositionRequestBody } from './drafts/composition-draft-http'

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const playbookSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const draftParserCodes = new Set([
  'composition_request_too_large',
  'composition_request_body_required',
  'composition_content_type_unsupported',
  'composition_request_utf8_invalid',
  'composition_json_invalid',
  'composition_json_duplicate_key',
  'composition_request_invalid',
])

export interface AuthoritativeCompositionHttpService {
  preview(
    actor: ActorContext,
    request: AuthoritativeCompositionHttpRequest,
  ): Promise<AuthoritativeCompositionResult>
  generate(
    actor: ActorContext,
    request: AuthoritativeCompositionHttpRequest,
    idempotencyKey: string,
    sourceDraftId?: string,
  ): Promise<StoreGeneratedRunResult>
  get(actor: ActorContext, runId: string): Promise<GeneratedRun>
  listArtifacts(
    actor: ActorContext,
    runId: string,
  ): Promise<readonly GeneratedArtifactMetadata[]>
  list(
    actor: ActorContext,
    query: GeneratedRunHistoryQuery,
  ): Promise<GeneratedRunPage>
}

export interface AuthoritativeCompositionRouteDependencies {
  readonly publicBaseUrl: string
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly service: AuthoritativeCompositionHttpService
}

interface ErrorLike {
  readonly code: string
  readonly message?: string
  readonly status?: number
  readonly details: Readonly<Record<string, unknown>>
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  )
}

function errorLike(caught: unknown): ErrorLike | null {
  if (caught === null || typeof caught !== 'object' || Array.isArray(caught))
    return null
  const candidate = caught as Readonly<Record<string, unknown>>
  if (typeof candidate.code !== 'string') return null
  return {
    code: candidate.code,
    ...(typeof candidate.message === 'string'
      ? { message: candidate.message }
      : {}),
    ...(typeof candidate.status === 'number'
      ? { status: candidate.status }
      : {}),
    details: plainObject(candidate.details) ? candidate.details : {},
  }
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: readonly Readonly<Record<string, unknown>>[],
  headers: Readonly<Record<string, string>> = {},
) {
  return Response.json(
    {
      error: {
        code,
        message,
        requestId,
        ...(details?.length ? { details } : {}),
      },
    },
    { status, headers: { 'Cache-Control': 'no-store', ...headers } },
  )
}

function mappedError(caught: unknown, requestId: string): Response {
  if (caught instanceof AuthenticatedWorkspaceContextError) {
    return errorResponse(
      caught.code === 'authentication_required' ? 401 : 403,
      caught.code,
      caught.code === 'authentication_required'
        ? 'Authentication required'
        : 'Access denied',
      requestId,
    )
  }
  const error = errorLike(caught)
  if (error?.code === 'authentication_required') {
    return errorResponse(401, error.code, 'Authentication required', requestId)
  }
  if (error?.code === 'workspace_access_denied') {
    return errorResponse(403, error.code, 'Access denied', requestId)
  }
  if (
    error?.code === 'composition_source_not_found' ||
    error?.code === 'generated_run_not_found'
  ) {
    return errorResponse(404, error.code, 'Resource not found', requestId)
  }
  if (error?.code === 'generated_run_idempotency_conflict') {
    return errorResponse(
      409,
      error.code,
      'Idempotency key is already associated with different composition input',
      requestId,
    )
  }
  if (error?.code === 'generated_run_lint_blocked') {
    const blockingRuleIds = Array.isArray(error.details.blockingRuleIds)
      ? error.details.blockingRuleIds.filter(
          (value): value is string => typeof value === 'string',
        )
      : []
    return errorResponse(
      422,
      error.code,
      'Immutable generation is blocked by composition findings',
      requestId,
      blockingRuleIds.map((ruleId) => ({
        path: 'lintFindings',
        rule: ruleId,
        message: 'Resolve this blocking finding before generation',
      })),
    )
  }
  if (error?.code === 'generated_run_idempotency_key_invalid') {
    return errorResponse(
      422,
      error.code,
      'Idempotency-Key must contain 1 to 255 characters without surrounding whitespace',
      requestId,
    )
  }
  if (
    error?.code === 'generated_run_query_invalid' ||
    error?.code === 'generated_run_cursor_invalid' ||
    error?.code === 'generated_run_list_limit_invalid' ||
    error?.code === 'generated_run_filter_invalid'
  ) {
    return errorResponse(
      422,
      error.code,
      'Generated task history query is invalid',
      requestId,
    )
  }
  if (error && draftParserCodes.has(error.code)) {
    return errorResponse(
      error.code === 'composition_request_too_large' ? 413 : 422,
      error.code,
      error.code === 'composition_request_too_large'
        ? 'Composition request is too large'
        : 'Composition request is invalid',
      requestId,
    )
  }
  return errorResponse(
    503,
    'composition_service_unavailable',
    'Composition service is temporarily unavailable',
    requestId,
  )
}

function mutationBoundary(
  request: Request,
  dependencies: AuthoritativeCompositionRouteDependencies,
  requestId: string,
  operation: (request: Request) => Promise<Response>,
): Promise<Response> {
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      if (
        sameOriginRequest.headers.get('origin') !==
        new URL(dependencies.publicBaseUrl).origin
      ) {
        return errorResponse(
          403,
          'invalid_origin',
          'Invalid request origin',
          requestId,
        )
      }
      return operation(sameOriginRequest)
    },
    dependencies.publicBaseUrl,
    () =>
      errorResponse(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}

async function parseAuthoritativeRequest(
  request: Request,
): Promise<AuthoritativeCompositionHttpRequest> {
  const parsed = await parseCompositionRequestBody(request)
  return {
    playbook: parsed.playbook,
    repositoryProfileRevisionId:
      parsed.draft.repositoryProfileRevisionId ?? null,
    inputs: parsed.draft.inputs as Readonly<Record<string, unknown>>,
    scopeOverrides: parsed.draft.scopeOverrides as Readonly<
      Record<string, unknown>
    >,
    workMode: parsed.draft.workMode,
    autonomyLevel: parsed.draft.autonomyLevel,
    outputFormat: parsed.draft.outputFormat,
  }
}

function lintSource(source: string): string {
  if (source === 'playbook') return 'playbook'
  if (source === 'repository-profile') return 'repository-profile'
  if (source === 'input') return 'user-input'
  if (source === 'policy') return 'platform-policy'
  return 'composer'
}

function provenanceSource(source: string): {
  readonly type: string
  readonly reference: string
} {
  if (source === 'platform-policy') {
    return { type: 'platform-policy', reference: 'platform-v1' }
  }
  for (const type of [
    'playbook',
    'repository-profile',
    'user-input',
    'inferred-default',
  ] as const) {
    if (source.startsWith(`${type}:`)) {
      return { type, reference: source.slice(type.length + 1) }
    }
  }
  return { type: 'inferred-default', reference: `composer:${source}` }
}

function safeIdentifier(value: string): string {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, '-')
    .replace(/^[^a-z]+/u, '')
    .slice(0, 120)
  return normalized || 'policy'
}

function resolvedPolicies(
  result: AuthoritativeCompositionResult,
): readonly Readonly<Record<string, unknown>>[] {
  const policies = result.preview.resolvedPolicies
  const playbook = result.snapshots.playbook
  const slug = String(playbook.slug ?? 'playbook')
  const version = String(playbook.version ?? 'unknown')
  const repositoryReference = result.repositoryProfileRevisionId ?? 'no-profile'
  return [
    ...Object.entries(policies.platform)
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([id, value]) => ({
        id: safeIdentifier(`platform.${id}`),
        value,
        source: { type: 'platform-policy', reference: 'platform-v1' },
        nonOverridable: true,
      })),
    ...Object.entries(policies.repository)
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([id, value]) => ({
        id: safeIdentifier(`repository.${id}`),
        value,
        source: {
          type: 'repository-profile',
          reference: repositoryReference,
        },
        nonOverridable: false,
      })),
    ...policies.appliedGuardrailIds.map((id) => ({
      id: safeIdentifier(`guardrail.${id}`),
      value: true,
      source: { type: 'playbook', reference: `${slug}@${version}` },
      nonOverridable: false,
    })),
    ...policies.unresolvedConditions.map((id) => ({
      id: safeIdentifier(`condition.${id}`),
      value: 'fail-closed',
      source: { type: 'playbook', reference: `${slug}@${version}` },
      nonOverridable: false,
    })),
    ...policies.confirmedUnsafeCommandIds.map((id) => ({
      id: safeIdentifier(`command-confirmation.${id}`),
      value: true,
      source: { type: 'user-input', reference: `command:${id}` },
      nonOverridable: false,
    })),
  ]
}

function projectProvenance(
  provenance: readonly unknown[],
  factAccesses: readonly {
    readonly path: string
    readonly found: boolean
    readonly result: string
  }[] = [],
) {
  return provenance.flatMap((entry, index) => {
    if (!plainObject(entry)) return []
    const sources = Array.isArray(entry.sources)
      ? entry.sources
          .filter((source): source is string => typeof source === 'string')
          .map(provenanceSource)
      : []
    if (typeof entry.blockId !== 'string' || sources.length === 0) return []
    return [
      {
        blockId: entry.blockId,
        sources,
        controlPath: null,
        factAccesses:
          index === 0
            ? factAccesses.flatMap((access) => {
                return [
                  {
                    path: access.path,
                    outcome:
                      access.found === false
                        ? 'missing'
                        : access.result === 'unknown'
                          ? 'type-mismatch'
                          : 'resolved',
                  },
                ]
              })
            : [],
      },
    ]
  })
}

function previewEnvelope(result: AuthoritativeCompositionResult) {
  const preview = result.preview
  const compatibilitySeverity =
    preview.compatibility.status === 'incompatible' ? 'error' : 'warning'
  return {
    normalizedInput: preview.normalizedInput,
    compatibility: {
      status: preview.compatibility.status,
      findings: preview.compatibility.reasons.map((message, index) => ({
        code: safeIdentifier(`compatibility.reason.${index + 1}`),
        severity: compatibilitySeverity,
        message,
        source: result.repositoryProfileRevisionId
          ? 'repository-profile'
          : 'playbook',
        controlPath: 'repositoryProfileRevisionId',
        capability: preview.compatibility.missingCapabilities[index] ?? null,
      })),
    },
    resolvedPolicies: resolvedPolicies(result),
    resolvedScope: {
      includedPaths: preview.resolvedScope.includedPaths,
      excludedPaths: preview.resolvedScope.excludedPaths,
      protectedPaths: preview.resolvedScope.protectedPaths,
      allowableChangeTypes: preview.resolvedScope.allowableChangeTypes,
      repositoryWideRead: preview.resolvedScope.repositoryWideRead,
    },
    blocks: preview.blocks,
    renderedPrompt: preview.renderedPrompt,
    renderDigest: preview.renderDigest,
    lintFindings: preview.lintFindings.map((finding) => ({
      ruleId: finding.ruleId.toLowerCase(),
      severity: finding.severity,
      message: finding.message,
      source: lintSource(finding.source),
      controlPath: finding.controlPath,
    })),
    exportReadiness: preview.exportReadiness,
    provenance: projectProvenance(
      preview.provenance,
      preview.conditionAccesses,
    ),
  }
}

function requiredRecord(
  value: unknown,
  label: string,
): Readonly<Record<string, unknown>> {
  if (!plainObject(value)) throw new Error(`${label} snapshot is invalid`)
  return value
}

function runSummary(run: GeneratedRun) {
  const playbook = requiredRecord(run.snapshots.playbook, 'Playbook')
  const policy = requiredRecord(run.snapshots.policy, 'Policy')
  const repository =
    run.snapshots.repositoryProfile === null
      ? null
      : requiredRecord(run.snapshots.repositoryProfile, 'Repository profile')
  const profile = repository
    ? plainObject(repository.profile)
      ? repository.profile
      : repository
    : null
  const metadata = profile?.metadata
  const repositoryMetadata = plainObject(metadata) ? metadata : null
  if (
    typeof playbook.slug !== 'string' ||
    typeof playbook.version !== 'string' ||
    typeof playbook.digest !== 'string' ||
    typeof policy.workMode !== 'string' ||
    typeof policy.autonomyLevel !== 'string'
  ) {
    throw new Error('Generated task snapshots are incomplete')
  }
  return {
    id: run.id,
    playbookSlug: playbook.slug,
    playbookVersion: playbook.version,
    playbookDigest: playbook.digest,
    repositoryName:
      repositoryMetadata && typeof repositoryMetadata.name === 'string'
        ? repositoryMetadata.name
        : null,
    repositoryProfileRevision:
      repository && typeof repository.revisionNumber === 'number'
        ? repository.revisionNumber
        : null,
    repositoryProfileDigest:
      repository && typeof repository.contentDigest === 'string'
        ? repository.contentDigest
        : null,
    workMode: policy.workMode,
    autonomyLevel: policy.autonomyLevel,
    renderDigest: run.renderDigest,
    generatedAt: run.generatedAt,
  }
}

function runEnvelope(
  run: GeneratedRun,
  artifacts: readonly GeneratedArtifactMetadata[] = [],
) {
  const summary = runSummary(run)
  const provenance = projectProvenance(run.snapshots.provenance)
  return {
    ...summary,
    renderedPrompt: run.renderedPrompt,
    snapshots: {
      playbook: run.snapshots.playbook,
      repositoryProfile: run.snapshots.repositoryProfile,
      normalizedInput: run.snapshots.normalizedInput,
      policy: run.snapshots.policy,
      provenance,
    },
    lintFindings: run.lint.findings.map((finding) => ({
      ruleId: finding.ruleId.toLowerCase(),
      severity: finding.severity,
      message: finding.message,
      source: lintSource(finding.source),
      controlPath: finding.controlPath ?? null,
    })),
    provenance,
    artifacts: artifacts.map((artifact) => ({
      id: artifact.id,
      runId: artifact.runId,
      type: artifact.artifactType,
      filename: artifact.filename,
      mediaType: artifact.mediaType,
      sizeBytes: Number(artifact.sizeBytes),
      sha256: artifact.sha256,
      createdAt: artifact.createdAt,
      expiresAt: artifact.expiresAt,
      downloadUrl: `/api/v1/artifacts/${artifact.id}/download`,
    })),
  }
}

function invalidRunQuery(): never {
  throw Object.assign(new Error('Invalid generated task history query'), {
    code: 'generated_run_query_invalid',
  })
}

function parseRunHistoryQuery(request: Request): GeneratedRunHistoryQuery {
  const params = new URL(request.url).searchParams
  const allowed = new Set(['cursor', 'limit', 'playbookSlug', 'repositoryId'])
  for (const key of params.keys()) {
    if (!allowed.has(key) || params.getAll(key).length !== 1) invalidRunQuery()
  }

  const cursor = params.get('cursor')
  const limitValue = params.get('limit')
  const playbookSlug = params.get('playbookSlug')
  const repositoryId = params.get('repositoryId')
  if (
    (cursor !== null && (cursor.length < 1 || cursor.length > 500)) ||
    (limitValue !== null && !/^[0-9]+$/u.test(limitValue)) ||
    (playbookSlug !== null &&
      (playbookSlug.length > 120 || !playbookSlugPattern.test(playbookSlug))) ||
    (repositoryId !== null && !uuidPattern.test(repositoryId))
  ) {
    invalidRunQuery()
  }
  const limit = limitValue === null ? 50 : Number(limitValue)
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) invalidRunQuery()

  return {
    ...(cursor === null ? {} : { cursor }),
    limit,
    ...(playbookSlug === null ? {} : { playbookSlug }),
    ...(repositoryId === null ? {} : { repositoryId }),
  }
}

function assertRunId(runId: string): void {
  if (!uuidPattern.test(runId)) {
    throw Object.assign(new Error('Generated task not found'), {
      code: 'generated_run_not_found',
    })
  }
}

function idempotencyKey(request: Request): string {
  const key = request.headers.get('idempotency-key')
  if (!key || key.length > 255 || key.trim() !== key) {
    throw Object.assign(new Error('Invalid idempotency key'), {
      code: 'generated_run_idempotency_key_invalid',
    })
  }
  return key
}

function sourceDraftId(request: Request): string | undefined {
  const draftId = request.headers.get('x-devrunbook-draft-id')
  if (draftId === null) return undefined
  if (!uuidPattern.test(draftId)) {
    throw Object.assign(new Error('Invalid source draft id'), {
      code: 'composition_request_invalid',
      details: {
        issues: [
          {
            path: 'headers.x-devrunbook-draft-id',
            message: 'X-DevRunbook-Draft-Id must be a UUID',
          },
        ],
      },
    })
  }
  return draftId
}

export function handlePreviewComposition(
  request: Request,
  dependencies: AuthoritativeCompositionRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  return mutationBoundary(
    request,
    dependencies,
    requestId,
    async (safeRequest) => {
      try {
        const actor = await dependencies.resolveContext(safeRequest)
        const composition = await parseAuthoritativeRequest(safeRequest)
        const result = await dependencies.service.preview(actor, composition)
        return Response.json(previewEnvelope(result), {
          headers: { 'Cache-Control': 'no-store' },
        })
      } catch (caught) {
        return mappedError(caught, requestId)
      }
    },
  )
}

export function handleGenerateRun(
  request: Request,
  dependencies: AuthoritativeCompositionRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  return mutationBoundary(
    request,
    dependencies,
    requestId,
    async (safeRequest) => {
      try {
        const actor = await dependencies.resolveContext(safeRequest)
        const key = idempotencyKey(safeRequest)
        const draftId = sourceDraftId(safeRequest)
        const composition = await parseAuthoritativeRequest(safeRequest)
        const result = await dependencies.service.generate(
          actor,
          composition,
          key,
          draftId,
        )
        return Response.json(runEnvelope(result.run), {
          status: result.created ? 201 : 200,
          headers: {
            'Cache-Control': 'no-store',
            ...(result.created ? {} : { 'Idempotency-Replayed': 'true' }),
          },
        })
      } catch (caught) {
        return mappedError(caught, requestId)
      }
    },
  )
}

export async function handleGetRun(
  request: Request,
  runId: string,
  dependencies: AuthoritativeCompositionRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  try {
    const actor = await dependencies.resolveContext(request)
    assertRunId(runId)
    const run = await dependencies.service.get(actor, runId)
    const artifacts = await dependencies.service.listArtifacts(actor, runId)
    return Response.json(runEnvelope(run, artifacts), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}

export async function handleListRuns(
  request: Request,
  dependencies: AuthoritativeCompositionRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  try {
    const actor = await dependencies.resolveContext(request)
    const query = parseRunHistoryQuery(request)
    const page = await dependencies.service.list(actor, query)
    return Response.json(
      {
        items: page.items.map(runSummary),
        nextCursor: page.nextCursor,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}
