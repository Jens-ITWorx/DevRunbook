import type {
  ActorContext,
  CompositionDraftResult,
  PatchCompositionDraftResult,
} from '@devrunbook/application'

import { handleAuthRequest } from '../../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../../server/authenticated-workspace-context'

const maximumDraftBytes = 1_048_576
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const semverPattern =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u
const workModes = new Set(['inspect', 'plan', 'guided', 'execute', 'recovery'])
const autonomyLevels = new Set([
  'observe',
  'diagnose',
  'plan',
  'implement',
  'verify',
  'repair',
])
const outputFormats = new Set(['prompt', 'markdown', 'run-pack'])
const createKeys = new Set([
  'playbook',
  'repositoryProfileRevisionId',
  'workMode',
  'autonomyLevel',
  'inputs',
  'scopeOverrides',
  'outputFormat',
])
const patchKeys = new Set([
  'repositoryProfileRevisionId',
  'workMode',
  'autonomyLevel',
  'inputs',
  'scopeOverrides',
  'outputFormat',
  'lastRenderDigest',
])
const scopeKeys = new Set([
  'includedPaths',
  'excludedPaths',
  'allowableChangeTypes',
  'repositoryWideRead',
])

export interface CompositionPlaybookReference {
  readonly slug: string
  readonly version: string
}

export interface CompositionDraftWrite {
  readonly repositoryProfileRevisionId?: string | null
  readonly inputs?: unknown
  readonly scopeOverrides?: unknown
  readonly autonomyLevel?: string
  readonly workMode?: string
  readonly outputFormat?: string
  readonly lastRenderDigest?: string | null
}

export interface CompositionDraftHttpResult {
  readonly result: CompositionDraftResult | PatchCompositionDraftResult
  readonly playbook: CompositionPlaybookReference
}

export interface CompositionDraftHttpService {
  create(
    actor: ActorContext,
    playbook: CompositionPlaybookReference,
    draft: Required<
      Pick<
        CompositionDraftWrite,
        'inputs' | 'autonomyLevel' | 'workMode' | 'outputFormat'
      >
    > &
      CompositionDraftWrite,
  ): Promise<CompositionDraftHttpResult>
  get(actor: ActorContext, draftId: string): Promise<CompositionDraftHttpResult>
  patch(
    actor: ActorContext,
    draftId: string,
    expectedEtag: string,
    patch: CompositionDraftWrite,
  ): Promise<CompositionDraftHttpResult>
}

export interface CompositionDraftRouteDependencies {
  readonly publicBaseUrl: string
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly service: CompositionDraftHttpService
}

interface SafeDetail {
  readonly path: string
  readonly rule: string
  readonly message: string
  readonly currentEtag?: string
  readonly currentRevision?: number
  readonly recovery?: string
}

class CompositionDraftHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: readonly SafeDetail[],
    readonly headers?: Readonly<Record<string, string>>,
  ) {
    super(message)
  }
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: readonly SafeDetail[],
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

function validation(
  code: string,
  message: string,
  path: string,
  status = 422,
): never {
  throw new CompositionDraftHttpError(status, code, message, [
    { path, rule: code, message },
  ])
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  )
}

function assertExactKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  path: string,
): void {
  const unknown = Object.keys(value).find((key) => !allowed.has(key))
  if (unknown) {
    validation(
      'composition_request_invalid',
      `Unsupported property: ${unknown}`,
      `${path}/${unknown}`,
    )
  }
}

export function parseStrictJson(text: string): unknown {
  let offset = 0
  const whitespace = /\s/u
  const number = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/uy

  function fail(): never {
    throw new SyntaxError('Invalid JSON document')
  }

  function skipWhitespace(): void {
    while (offset < text.length && whitespace.test(text[offset]!)) offset += 1
  }

  function parseString(): string {
    if (text[offset] !== '"') fail()
    const start = offset
    offset += 1
    while (offset < text.length) {
      const character = text[offset]
      if (character === '\\') {
        offset += 2
        continue
      }
      offset += 1
      if (character === '"') {
        return JSON.parse(text.slice(start, offset)) as string
      }
    }
    return fail()
  }

  function parseValue(): void {
    skipWhitespace()
    const character = text[offset]
    if (character === '{') return parseObject()
    if (character === '[') return parseArray()
    if (character === '"') {
      parseString()
      return
    }
    for (const literal of ['true', 'false', 'null']) {
      if (text.startsWith(literal, offset)) {
        offset += literal.length
        return
      }
    }
    number.lastIndex = offset
    const match = number.exec(text)
    if (!match) fail()
    offset = number.lastIndex
  }

  function parseObject(): void {
    offset += 1
    skipWhitespace()
    const keys = new Set<string>()
    if (text[offset] === '}') {
      offset += 1
      return
    }
    while (offset < text.length) {
      const key = parseString()
      if (keys.has(key)) {
        validation(
          'composition_json_duplicate_key',
          'JSON objects must not contain duplicate keys',
          '/',
        )
      }
      keys.add(key)
      skipWhitespace()
      if (text[offset] !== ':') fail()
      offset += 1
      parseValue()
      skipWhitespace()
      if (text[offset] === '}') {
        offset += 1
        return
      }
      if (text[offset] !== ',') fail()
      offset += 1
      skipWhitespace()
    }
    fail()
  }

  function parseArray(): void {
    offset += 1
    skipWhitespace()
    if (text[offset] === ']') {
      offset += 1
      return
    }
    while (offset < text.length) {
      parseValue()
      skipWhitespace()
      if (text[offset] === ']') {
        offset += 1
        return
      }
      if (text[offset] !== ',') fail()
      offset += 1
    }
    fail()
  }

  try {
    parseValue()
    skipWhitespace()
    if (offset !== text.length) fail()
    return JSON.parse(text) as unknown
  } catch (error) {
    if (error instanceof CompositionDraftHttpError) throw error
    validation(
      'composition_json_invalid',
      'Request body must contain valid JSON',
      '/',
    )
  }
}

async function readBoundedBody(request: Request): Promise<Uint8Array> {
  const declaredLength = request.headers.get('content-length')
  if (
    declaredLength !== null &&
    (!/^\d+$/u.test(declaredLength) ||
      Number(declaredLength) > maximumDraftBytes)
  ) {
    validation(
      'composition_request_too_large',
      `Request body must not exceed ${maximumDraftBytes} bytes`,
      '/',
      413,
    )
  }
  if (!request.body) {
    validation(
      'composition_request_body_required',
      'Request body is required',
      '/',
    )
  }
  const reader = request.body!.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > maximumDraftBytes) {
      await reader.cancel()
      validation(
        'composition_request_too_large',
        `Request body must not exceed ${maximumDraftBytes} bytes`,
        '/',
        413,
      )
    }
    chunks.push(value)
  }
  const body = new Uint8Array(length)
  let bodyOffset = 0
  for (const chunk of chunks) {
    body.set(chunk, bodyOffset)
    bodyOffset += chunk.length
  }
  return body
}

async function parseJsonBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get('content-type')
  const [mediaType, ...parameters] =
    contentType?.split(';').map((part) => part.trim().toLowerCase()) ?? []
  if (
    mediaType !== 'application/json' ||
    parameters.some((parameter) => parameter !== 'charset=utf-8')
  ) {
    validation(
      'composition_content_type_unsupported',
      'Composition drafts require application/json',
      'headers.content-type',
    )
  }
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(
      await readBoundedBody(request),
    )
  } catch (error) {
    if (error instanceof CompositionDraftHttpError) throw error
    validation(
      'composition_request_utf8_invalid',
      'Request body must be valid UTF-8',
      '/',
    )
  }
  return parseStrictJson(text)
}

function requiredString(
  value: unknown,
  path: string,
  allowed?: ReadonlySet<string>,
): string {
  if (typeof value !== 'string' || value.length === 0) {
    validation('composition_request_invalid', 'Value must be a string', path)
  }
  if (allowed && !allowed.has(value)) {
    validation(
      'composition_request_invalid',
      'Value is not one of the governed options',
      path,
    )
  }
  return value
}

function repositoryRevision(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !uuidPattern.test(value)) {
    validation(
      'composition_request_invalid',
      'Repository profile revision must be a UUID or null',
      '/repositoryProfileRevisionId',
    )
  }
  return value
}

function renderDigest(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value)) {
    validation(
      'composition_request_invalid',
      'lastRenderDigest must be a lowercase SHA-256 digest or null',
      '/lastRenderDigest',
    )
  }
  return value
}

function containsUnsafeControl(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0)!
    return (
      codePoint <= 0x1f ||
      codePoint === 0x7f ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2066 && codePoint <= 0x2069)
    )
  })
}

function validateScope(value: unknown): Record<string, unknown> {
  if (!plainObject(value)) {
    validation(
      'composition_request_invalid',
      'scopeOverrides must be an object',
      '/scopeOverrides',
    )
  }
  assertExactKeys(value, scopeKeys, '/scopeOverrides')
  for (const key of ['includedPaths', 'excludedPaths'] as const) {
    const candidate = value[key]
    if (
      candidate !== undefined &&
      (!Array.isArray(candidate) ||
        candidate.length > 100 ||
        new Set(candidate).size !== candidate.length ||
        candidate.some(
          (item) =>
            typeof item !== 'string' ||
            item.length === 0 ||
            item.length > 500 ||
            item.startsWith('/') ||
            item.includes('\\') ||
            item.split('/').includes('..') ||
            containsUnsafeControl(item),
        ))
    ) {
      validation(
        'composition_request_invalid',
        `${key} must contain unique normalized relative paths`,
        `/scopeOverrides/${key}`,
      )
    }
  }
  const changeTypes = value.allowableChangeTypes
  if (
    changeTypes !== undefined &&
    (!Array.isArray(changeTypes) ||
      changeTypes.length > 30 ||
      new Set(changeTypes).size !== changeTypes.length ||
      changeTypes.some(
        (item) =>
          typeof item !== 'string' ||
          item.length > 80 ||
          !/^[a-z][a-z0-9-]*$/u.test(item),
      ))
  ) {
    validation(
      'composition_request_invalid',
      'allowableChangeTypes must contain unique governed identifiers',
      '/scopeOverrides/allowableChangeTypes',
    )
  }
  if (
    value.repositoryWideRead !== undefined &&
    typeof value.repositoryWideRead !== 'boolean'
  ) {
    validation(
      'composition_request_invalid',
      'repositoryWideRead must be a boolean',
      '/scopeOverrides/repositoryWideRead',
    )
  }
  return value
}

export async function parseCompositionRequestBody(request: Request): Promise<{
  readonly playbook: CompositionPlaybookReference
  readonly draft: Required<
    Pick<
      CompositionDraftWrite,
      'inputs' | 'autonomyLevel' | 'workMode' | 'outputFormat'
    >
  > &
    CompositionDraftWrite
}> {
  const value = await parseJsonBody(request)
  if (!plainObject(value)) {
    validation(
      'composition_request_invalid',
      'Request body must be an object',
      '/',
    )
  }
  assertExactKeys(value, createKeys, '/')
  if (!plainObject(value.playbook)) {
    validation(
      'composition_request_invalid',
      'playbook must be an object',
      '/playbook',
    )
  }
  assertExactKeys(value.playbook, new Set(['slug', 'version']), '/playbook')
  const slug = requiredString(value.playbook.slug, '/playbook/slug')
  const version = requiredString(value.playbook.version, '/playbook/version')
  if (slug.length > 120 || !slugPattern.test(slug)) {
    validation(
      'composition_request_invalid',
      'playbook.slug must be a governed slug',
      '/playbook/slug',
    )
  }
  if (version.length > 120 || !semverPattern.test(version)) {
    validation(
      'composition_request_invalid',
      'playbook.version must be Semantic Versioning',
      '/playbook/version',
    )
  }
  if (!plainObject(value.inputs)) {
    validation(
      'composition_request_invalid',
      'inputs must be an object',
      '/inputs',
    )
  }
  return {
    playbook: { slug, version },
    draft: {
      ...(value.repositoryProfileRevisionId === undefined
        ? {}
        : {
            repositoryProfileRevisionId: repositoryRevision(
              value.repositoryProfileRevisionId,
            ),
          }),
      inputs: value.inputs,
      scopeOverrides: validateScope(value.scopeOverrides ?? {}),
      workMode: requiredString(value.workMode, '/workMode', workModes),
      autonomyLevel: requiredString(
        value.autonomyLevel,
        '/autonomyLevel',
        autonomyLevels,
      ),
      outputFormat:
        value.outputFormat === undefined
          ? 'prompt'
          : requiredString(value.outputFormat, '/outputFormat', outputFormats),
    },
  }
}

async function parsePatchRequest(
  request: Request,
): Promise<CompositionDraftWrite> {
  const value = await parseJsonBody(request)
  if (!plainObject(value) || Object.keys(value).length === 0) {
    validation(
      'composition_request_invalid',
      'Patch body must be a non-empty object',
      '/',
    )
  }
  assertExactKeys(value, patchKeys, '/')
  return {
    ...('repositoryProfileRevisionId' in value
      ? {
          repositoryProfileRevisionId: repositoryRevision(
            value.repositoryProfileRevisionId,
          ),
        }
      : {}),
    ...('inputs' in value
      ? plainObject(value.inputs)
        ? { inputs: value.inputs }
        : validation(
            'composition_request_invalid',
            'inputs must be an object',
            '/inputs',
          )
      : {}),
    ...('scopeOverrides' in value
      ? { scopeOverrides: validateScope(value.scopeOverrides) }
      : {}),
    ...('workMode' in value
      ? { workMode: requiredString(value.workMode, '/workMode', workModes) }
      : {}),
    ...('autonomyLevel' in value
      ? {
          autonomyLevel: requiredString(
            value.autonomyLevel,
            '/autonomyLevel',
            autonomyLevels,
          ),
        }
      : {}),
    ...('outputFormat' in value
      ? {
          outputFormat: requiredString(
            value.outputFormat,
            '/outputFormat',
            outputFormats,
          ),
        }
      : {}),
    ...('lastRenderDigest' in value
      ? { lastRenderDigest: renderDigest(value.lastRenderDigest) }
      : {}),
  }
}

function assertDraftId(draftId: string): void {
  if (!uuidPattern.test(draftId)) {
    throw new CompositionDraftHttpError(
      404,
      'composition_draft_not_found',
      'Composition draft not found',
    )
  }
}

function assertDraftEtag(etag: string): void {
  if (!/^"draft:[1-9]\d*"$/u.test(etag)) {
    validation(
      'composition_draft_etag_invalid',
      'If-Match must contain a strong composition draft ETag',
      'headers.if-match',
    )
  }
}

function draftEnvelope(
  result: CompositionDraftHttpResult,
): Readonly<Record<string, unknown>> {
  const { draft } = result.result
  return {
    id: draft.id,
    revision: draft.revision,
    request: {
      playbook: result.playbook,
      repositoryProfileRevisionId: draft.repositoryProfileRevisionId,
      workMode: draft.workMode,
      autonomyLevel: draft.autonomyLevel,
      inputs: draft.inputs,
      scopeOverrides: draft.scopeOverrides,
      outputFormat: draft.outputFormat,
    },
    lastRenderDigest: draft.lastRenderDigest,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
  }
}

function applicationError(caught: unknown): {
  readonly code: string
  readonly details: Readonly<Record<string, unknown>>
} | null {
  if (caught === null || typeof caught !== 'object') return null
  const candidate = caught as Record<string, unknown>
  if (typeof candidate.code !== 'string') return null
  return {
    code: candidate.code,
    details: plainObject(candidate.details) ? candidate.details : {},
  }
}

function issueDetails(value: unknown): SafeDetail[] | undefined {
  if (!Array.isArray(value)) return undefined
  const details = value.flatMap((issue): SafeDetail[] =>
    typeof issue === 'string'
      ? [
          {
            path: '/',
            rule: 'composition_draft_invalid',
            message: issue.slice(0, 500),
          },
        ]
      : [],
  )
  return details.length ? details : undefined
}

function mappedError(caught: unknown, requestId: string): Response {
  if (caught instanceof CompositionDraftHttpError) {
    return errorResponse(
      caught.status,
      caught.code,
      caught.message,
      requestId,
      caught.details,
      caught.headers,
    )
  }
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
  const application = applicationError(caught)
  if (application?.code === 'authentication_required') {
    return errorResponse(
      401,
      application.code,
      'Authentication required',
      requestId,
    )
  }
  if (application?.code === 'workspace_access_denied') {
    return errorResponse(403, application.code, 'Access denied', requestId)
  }
  if (application?.code === 'composition_draft_not_found') {
    return errorResponse(
      404,
      application.code,
      'Composition draft not found',
      requestId,
    )
  }
  if (application?.code === 'composition_draft_conflict') {
    const currentEtag =
      typeof application.details.currentEtag === 'string' &&
      /^"draft:[1-9]\d*"$/u.test(application.details.currentEtag)
        ? application.details.currentEtag
        : undefined
    const currentRevision =
      typeof application.details.currentRevision === 'number'
        ? application.details.currentRevision
        : undefined
    const recovery =
      application.details.recovery === 'reload-and-review'
        ? application.details.recovery
        : undefined
    return errorResponse(
      409,
      application.code,
      'Composition draft changed; reload and review before saving',
      requestId,
      [
        {
          path: 'headers.if-match',
          rule: 'etag-conflict',
          message: 'The supplied draft ETag is stale',
          ...(currentEtag ? { currentEtag } : {}),
          ...(currentRevision ? { currentRevision } : {}),
          ...(recovery ? { recovery } : {}),
        },
      ],
      currentEtag ? { ETag: currentEtag } : {},
    )
  }
  if (
    application?.code === 'composition_draft_invalid' ||
    application?.code === 'composition_draft_etag_invalid'
  ) {
    return errorResponse(
      422,
      application.code,
      'Composition draft is invalid',
      requestId,
      issueDetails(application.details.issues),
    )
  }
  return errorResponse(
    503,
    'composition_draft_service_unavailable',
    'Composition draft service is temporarily unavailable',
    requestId,
  )
}

function mutationBoundary(
  request: Request,
  dependencies: CompositionDraftRouteDependencies,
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

export function handleCreateCompositionDraft(
  request: Request,
  dependencies: CompositionDraftRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  return mutationBoundary(
    request,
    dependencies,
    requestId,
    async (safeRequest) => {
      try {
        const actor = await dependencies.resolveContext(safeRequest)
        const parsed = await parseCompositionRequestBody(safeRequest)
        const created = await dependencies.service.create(
          actor,
          parsed.playbook,
          parsed.draft,
        )
        return Response.json(draftEnvelope(created), {
          status: 201,
          headers: {
            ETag: created.result.etag,
            'Cache-Control': 'no-store',
          },
        })
      } catch (caught) {
        return mappedError(caught, requestId)
      }
    },
  )
}

export async function handleGetCompositionDraft(
  request: Request,
  draftId: string,
  dependencies: CompositionDraftRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  try {
    const actor = await dependencies.resolveContext(request)
    assertDraftId(draftId)
    const result = await dependencies.service.get(actor, draftId)
    return Response.json(draftEnvelope(result), {
      headers: { ETag: result.result.etag, 'Cache-Control': 'no-store' },
    })
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}

export function handlePatchCompositionDraft(
  request: Request,
  draftId: string,
  dependencies: CompositionDraftRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  return mutationBoundary(
    request,
    dependencies,
    requestId,
    async (safeRequest) => {
      try {
        const actor = await dependencies.resolveContext(safeRequest)
        assertDraftId(draftId)
        const expectedEtag = safeRequest.headers.get('if-match')
        if (expectedEtag === null) {
          throw new CompositionDraftHttpError(
            428,
            'composition_draft_precondition_required',
            'If-Match is required',
          )
        }
        assertDraftEtag(expectedEtag)
        const patch = await parsePatchRequest(safeRequest)
        const result = await dependencies.service.patch(
          actor,
          draftId,
          expectedEtag,
          patch,
        )
        return Response.json(draftEnvelope(result), {
          headers: { ETag: result.result.etag, 'Cache-Control': 'no-store' },
        })
      } catch (caught) {
        return mappedError(caught, requestId)
      }
    },
  )
}
