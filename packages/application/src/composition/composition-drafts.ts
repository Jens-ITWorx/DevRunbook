import {
  autonomyLevels,
  DomainError,
  type AutonomyLevel,
} from '@devrunbook/domain'

import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
  type WorkspaceAuthorizationLookup,
} from '../auth/workspace-authorization'

export const compositionWorkModes = [
  'inspect',
  'plan',
  'guided',
  'execute',
  'recovery',
] as const
export type CompositionWorkMode = (typeof compositionWorkModes)[number]

export const compositionOutputFormats = [
  'prompt',
  'markdown',
  'run-pack',
] as const
export type CompositionOutputFormat = (typeof compositionOutputFormats)[number]

export type CompositionJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly CompositionJsonValue[]
  | CompositionJsonObject

export interface CompositionJsonObject {
  readonly [key: string]: CompositionJsonValue
}

export interface CompositionDraft {
  readonly id: string
  readonly workspaceId: string
  readonly playbookVersionId: string
  readonly repositoryProfileRevisionId: string | null
  readonly inputs: CompositionJsonObject
  readonly scopeOverrides: CompositionJsonObject
  readonly policyOverrides: CompositionJsonObject
  readonly autonomyLevel: AutonomyLevel
  readonly workMode: CompositionWorkMode
  readonly outputFormat: CompositionOutputFormat
  readonly lastRenderDigest: string | null
  readonly revision: number
  readonly createdBy: string
  readonly createdAt: string
  readonly updatedAt: string
}

export interface CreateCompositionDraftStoreRequest {
  readonly workspaceId: string
  readonly createdBy: string
  readonly playbookVersionId: string
  readonly repositoryProfileRevisionId: string | null
  readonly inputs: CompositionJsonObject
  readonly scopeOverrides: CompositionJsonObject
  readonly policyOverrides: CompositionJsonObject
  readonly autonomyLevel: AutonomyLevel
  readonly workMode: CompositionWorkMode
  readonly outputFormat: CompositionOutputFormat
  readonly lastRenderDigest: string | null
}

export interface PatchCompositionDraftStoreRequest {
  readonly workspaceId: string
  readonly draftId: string
  readonly expectedRevision: number
  readonly repositoryProfileRevisionId?: string | null
  readonly inputs?: CompositionJsonObject
  readonly scopeOverrides?: CompositionJsonObject
  readonly policyOverrides?: CompositionJsonObject
  readonly autonomyLevel?: AutonomyLevel
  readonly workMode?: CompositionWorkMode
  readonly outputFormat?: CompositionOutputFormat
  readonly lastRenderDigest?: string | null
}

export interface PatchCompositionDraftStoreResult {
  readonly draft: CompositionDraft
  readonly changed: boolean
}

export interface CompositionDraftStore {
  /** Returns null when an immutable referenced resource is not accessible. */
  create(
    request: CreateCompositionDraftStoreRequest,
  ): Promise<CompositionDraft | null>
  findByIdForWorkspace(
    workspaceId: string,
    draftId: string,
  ): Promise<CompositionDraft | null>
  /**
   * Applies the patch under a row lock. Missing and cross-workspace targets are
   * concealed as null; stale revisions fail with composition_draft_conflict.
   */
  patchWithRevision(
    request: PatchCompositionDraftStoreRequest,
  ): Promise<PatchCompositionDraftStoreResult | null>
}

export interface CompositionDraftDependencies {
  readonly authorization: WorkspaceAuthorizationLookup
  readonly store: CompositionDraftStore
}

export interface CompositionDraftActorRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
}

export interface CreateCompositionDraftRequest extends CompositionDraftActorRequest {
  readonly playbookVersionId: string
  readonly repositoryProfileRevisionId?: string | null
  readonly inputs: unknown
  readonly scopeOverrides?: unknown
  readonly policyOverrides?: unknown
  readonly autonomyLevel: string
  readonly workMode: string
  readonly outputFormat?: string
  readonly lastRenderDigest?: string | null
}

export interface GetCompositionDraftRequest extends CompositionDraftActorRequest {
  readonly draftId: string
}

export interface PatchCompositionDraftRequest extends GetCompositionDraftRequest {
  readonly expectedEtag: string
  readonly patch: {
    readonly repositoryProfileRevisionId?: string | null
    readonly inputs?: unknown
    readonly scopeOverrides?: unknown
    readonly policyOverrides?: unknown
    readonly autonomyLevel?: string
    readonly workMode?: string
    readonly outputFormat?: string
    readonly lastRenderDigest?: string | null
  }
}

export interface CompositionDraftResult {
  readonly draft: CompositionDraft
  readonly etag: string
}

export interface PatchCompositionDraftResult extends CompositionDraftResult {
  readonly changed: boolean
}

function draftNotFound(): never {
  throw new DomainError(
    'composition_draft_not_found',
    'Composition draft not found',
  )
}

function invalidDraft(issues: readonly string[]): never {
  throw new DomainError(
    'composition_draft_invalid',
    'Composition draft is invalid',
    {
      issues,
    },
  )
}

function immutableJson(
  value: unknown,
  path: string,
  depth = 0,
): CompositionJsonValue {
  if (depth > 20) invalidDraft([`${path} exceeds the maximum nesting depth`])
  if (
    value === null ||
    typeof value === 'boolean' ||
    typeof value === 'string'
  ) {
    return value
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      invalidDraft([`${path} must contain finite numbers`])
    return value
  }
  if (Array.isArray(value)) {
    if (value.length > 100)
      invalidDraft([`${path} must contain at most 100 items`])
    return Object.freeze(
      value.map((item, index) =>
        immutableJson(item, `${path}/${index}`, depth + 1),
      ),
    )
  }
  if (
    typeof value !== 'object' ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    invalidDraft([`${path} must contain only JSON values`])
  }
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length > 100)
    invalidDraft([`${path} must contain at most 100 properties`])
  return Object.freeze(
    Object.fromEntries(
      entries.map(([key, item]) => {
        if (key.length === 0 || key.length > 120) {
          invalidDraft([`${path} contains an invalid property name`])
        }
        return [key, immutableJson(item, `${path}/${key}`, depth + 1)]
      }),
    ),
  )
}

function jsonObject(value: unknown, path: string): CompositionJsonObject {
  const normalized = immutableJson(value, path)
  if (
    normalized === null ||
    Array.isArray(normalized) ||
    typeof normalized !== 'object'
  ) {
    invalidDraft([`${path} must be an object`])
  }
  return normalized as CompositionJsonObject
}

function validDigest(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null
  if (!/^[a-f0-9]{64}$/u.test(value)) {
    invalidDraft(['lastRenderDigest must be a lowercase SHA-256 digest'])
  }
  return value
}

function validAutonomy(value: string): AutonomyLevel {
  if (!autonomyLevels.includes(value as AutonomyLevel)) {
    invalidDraft(['autonomyLevel is invalid'])
  }
  return value as AutonomyLevel
}

function validWorkMode(value: string): CompositionWorkMode {
  if (!compositionWorkModes.includes(value as CompositionWorkMode)) {
    invalidDraft(['workMode is invalid'])
  }
  return value as CompositionWorkMode
}

function validOutputFormat(value: string | undefined): CompositionOutputFormat {
  const format = value ?? 'prompt'
  if (!compositionOutputFormats.includes(format as CompositionOutputFormat)) {
    invalidDraft(['outputFormat is invalid'])
  }
  return format as CompositionOutputFormat
}

export function formatCompositionDraftEtag(revision: number): string {
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw new RangeError('Draft ETag revision must be a positive safe integer')
  }
  return `"draft:${revision}"`
}

export function parseCompositionDraftEtag(value: string): number {
  const match = /^"draft:([1-9]\d*)"$/u.exec(value)
  const revision = match ? Number(match[1]) : Number.NaN
  if (!Number.isSafeInteger(revision)) {
    throw new DomainError(
      'composition_draft_etag_invalid',
      'A valid current composition draft ETag is required',
    )
  }
  return revision
}

async function authorize(
  dependencies: CompositionDraftDependencies,
  request: CompositionDraftActorRequest,
  action: 'read' | 'write',
): Promise<string> {
  const context = await authorizeWorkspaceAction(dependencies.authorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action,
  })
  return context.userId
}

export async function createCompositionDraft(
  dependencies: CompositionDraftDependencies,
  request: CreateCompositionDraftRequest,
): Promise<CompositionDraftResult> {
  const createdBy = await authorize(dependencies, request, 'write')
  const draft = await dependencies.store.create({
    workspaceId: request.workspaceId,
    createdBy,
    playbookVersionId: request.playbookVersionId,
    repositoryProfileRevisionId: request.repositoryProfileRevisionId ?? null,
    inputs: jsonObject(request.inputs, '/inputs'),
    scopeOverrides: jsonObject(request.scopeOverrides ?? {}, '/scopeOverrides'),
    policyOverrides: jsonObject(
      request.policyOverrides ?? {},
      '/policyOverrides',
    ),
    autonomyLevel: validAutonomy(request.autonomyLevel),
    workMode: validWorkMode(request.workMode),
    outputFormat: validOutputFormat(request.outputFormat),
    lastRenderDigest: validDigest(request.lastRenderDigest),
  })
  if (!draft) draftNotFound()
  return { draft, etag: formatCompositionDraftEtag(draft.revision) }
}

export async function getCompositionDraft(
  dependencies: CompositionDraftDependencies,
  request: GetCompositionDraftRequest,
): Promise<CompositionDraftResult> {
  await authorize(dependencies, request, 'read')
  const draft = await dependencies.store.findByIdForWorkspace(
    request.workspaceId,
    request.draftId,
  )
  if (!draft) draftNotFound()
  return { draft, etag: formatCompositionDraftEtag(draft.revision) }
}

export async function patchCompositionDraft(
  dependencies: CompositionDraftDependencies,
  request: PatchCompositionDraftRequest,
): Promise<PatchCompositionDraftResult> {
  await authorize(dependencies, request, 'write')
  const patchKeys = Object.keys(request.patch)
  const supportedPatchKeys = new Set([
    'repositoryProfileRevisionId',
    'inputs',
    'scopeOverrides',
    'policyOverrides',
    'autonomyLevel',
    'workMode',
    'outputFormat',
    'lastRenderDigest',
  ])
  if (patchKeys.length === 0) {
    invalidDraft(['patch must contain at least one property'])
  }
  if (patchKeys.some((key) => !supportedPatchKeys.has(key))) {
    invalidDraft(['patch contains an unsupported property'])
  }
  const patch: PatchCompositionDraftStoreRequest = {
    workspaceId: request.workspaceId,
    draftId: request.draftId,
    expectedRevision: parseCompositionDraftEtag(request.expectedEtag),
    ...('repositoryProfileRevisionId' in request.patch
      ? {
          repositoryProfileRevisionId:
            request.patch.repositoryProfileRevisionId,
        }
      : {}),
    ...('inputs' in request.patch
      ? { inputs: jsonObject(request.patch.inputs, '/inputs') }
      : {}),
    ...('scopeOverrides' in request.patch
      ? {
          scopeOverrides: jsonObject(
            request.patch.scopeOverrides,
            '/scopeOverrides',
          ),
        }
      : {}),
    ...('policyOverrides' in request.patch
      ? {
          policyOverrides: jsonObject(
            request.patch.policyOverrides,
            '/policyOverrides',
          ),
        }
      : {}),
    ...(request.patch.autonomyLevel === undefined
      ? {}
      : { autonomyLevel: validAutonomy(request.patch.autonomyLevel) }),
    ...(request.patch.workMode === undefined
      ? {}
      : { workMode: validWorkMode(request.patch.workMode) }),
    ...(request.patch.outputFormat === undefined
      ? {}
      : { outputFormat: validOutputFormat(request.patch.outputFormat) }),
    ...('lastRenderDigest' in request.patch
      ? { lastRenderDigest: validDigest(request.patch.lastRenderDigest) }
      : {}),
  }
  const result = await dependencies.store.patchWithRevision(patch)
  if (!result) draftNotFound()
  return {
    ...result,
    etag: formatCompositionDraftEtag(result.draft.revision),
  }
}
