import type {
  ActorContext,
  AppendRepositoryProfileRevisionResult,
  RepositoryListQuery,
  RepositoryPage,
  RepositoryProfileRevisionResult,
  RepositorySummary,
} from '@devrunbook/application'
import {
  parseRepositoryProfile,
  RepositoryProfileImportError,
} from '@devrunbook/repository-intel'

import { handleAuthRequest } from '../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../server/authenticated-workspace-context'

const maximumProfileBytes = 1_048_576
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const listQueryKeys = new Set(['cursor', 'limit', 'source', 'archived', 'q'])

export interface RepositoryHttpService {
  list(actor: ActorContext, query: RepositoryListQuery): Promise<RepositoryPage>
  get(actor: ActorContext, repositoryId: string): Promise<RepositorySummary>
  create(
    actor: ActorContext,
    displayName: string,
    profileDraft: unknown,
  ): Promise<{
    readonly repository: RepositorySummary
    readonly revision: RepositoryProfileRevisionResult['revision']
    readonly etag: string
  }>
  getProfile(
    actor: ActorContext,
    repositoryId: string,
  ): Promise<RepositoryProfileRevisionResult>
  putProfile(
    actor: ActorContext,
    repositoryId: string,
    expectedEtag: string,
    profileDraft: unknown,
  ): Promise<AppendRepositoryProfileRevisionResult>
  exportProfile(
    actor: ActorContext,
    repositoryId: string,
    format: 'json' | 'yaml',
  ): Promise<{
    readonly contentType: 'application/json' | 'application/yaml'
    readonly body: string
    readonly etag: string
  }>
}

export interface RepositoryRouteDependencies {
  readonly publicBaseUrl: string
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly service: RepositoryHttpService
}

interface SafeDetail {
  readonly path: string
  readonly rule: string
  readonly message: string
  readonly remediation?: string
  readonly currentEtag?: string
  readonly currentRevision?: number
  readonly recovery?: string
}

class RepositoryHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: readonly SafeDetail[],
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
    { status },
  )
}

function validation(
  code: string,
  message: string,
  path: string,
  remediation?: string,
): never {
  throw new RepositoryHttpError(422, code, message, [
    {
      path,
      rule: code,
      message,
      ...(remediation ? { remediation } : {}),
    },
  ])
}

function mediaType(request: Request): string {
  return (
    request.headers
      .get('content-type')
      ?.split(';', 1)[0]!
      .trim()
      .toLowerCase() ?? ''
  )
}

async function readBoundedBody(
  request: Request,
  maximumBytes = maximumProfileBytes,
): Promise<Uint8Array> {
  const declaredLength = request.headers.get('content-length')
  if (
    declaredLength !== null &&
    (!/^\d+$/u.test(declaredLength) || Number(declaredLength) > maximumBytes)
  ) {
    validation(
      'repository_profile_too_large',
      `Request body must not exceed ${maximumBytes} bytes`,
      '/',
    )
  }
  if (!request.body)
    validation('request_body_required', 'Request body is required', '/')
  const reader = request.body!.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > maximumBytes) {
      await reader.cancel()
      validation(
        'repository_profile_too_large',
        `Request body must not exceed ${maximumBytes} bytes`,
        '/',
      )
    }
    chunks.push(value)
  }
  const body = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.length
  }
  return body
}

function decodeUtf8(body: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    validation('request_utf8_invalid', 'Request body must be valid UTF-8', '/')
  }
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  )
}

function withProfileSource(
  profileDraft: unknown,
  source: 'manual' | 'imported',
): unknown {
  if (!plainObject(profileDraft) || !plainObject(profileDraft.metadata)) {
    return profileDraft
  }
  return {
    ...profileDraft,
    metadata: { ...profileDraft.metadata, source },
  }
}

async function parseCreateBody(request: Request): Promise<{
  readonly displayName: string
  readonly initialProfile: unknown
}> {
  const type = mediaType(request)
  const format =
    type === 'application/json'
      ? 'json'
      : type === 'application/yaml'
        ? 'yaml'
        : null
  if (!format) {
    validation(
      'repository_content_type_unsupported',
      'Repository creation requires application/json or application/yaml',
      'headers.content-type',
    )
  }
  const text = decodeUtf8(await readBoundedBody(request))
  const value = parseRepositoryProfile(text, format)
  if (!plainObject(value)) {
    validation(
      'repository_request_invalid',
      'Request body must be an object',
      '/',
    )
  }
  const keys = Object.keys(value).sort()
  const isManualWrapper =
    format === 'json' &&
    keys.length === 2 &&
    keys[0] === 'displayName' &&
    keys[1] === 'initialProfile'
  if (isManualWrapper) {
    if (typeof value.displayName !== 'string') {
      validation(
        'repository_request_invalid',
        'displayName must be a string',
        '/displayName',
      )
    }
    return {
      displayName: value.displayName,
      initialProfile: withProfileSource(value.initialProfile, 'manual'),
    }
  }
  if (!plainObject(value.metadata) || typeof value.metadata.name !== 'string') {
    validation(
      'repository_request_invalid',
      'Imported RepositoryProfile metadata.name must be a string',
      '/metadata/name',
    )
  }
  return {
    displayName: value.metadata.name,
    initialProfile: withProfileSource(value, 'imported'),
  }
}

async function parseProfileBody(request: Request): Promise<unknown> {
  const type = mediaType(request)
  const format =
    type === 'application/json'
      ? 'json'
      : type === 'application/yaml'
        ? 'yaml'
        : null
  if (!format) {
    validation(
      'repository_content_type_unsupported',
      'RepositoryProfile requires application/json or application/yaml',
      'headers.content-type',
    )
  }
  return parseRepositoryProfile(await readBoundedBody(request), format)
}

function oneValue(parameters: URLSearchParams, name: string): string | null {
  const values = parameters.getAll(name)
  if (values.length > 1) {
    validation(
      'repository_query_invalid',
      `${name} must be supplied at most once`,
      `query.${name}`,
    )
  }
  return values[0] ?? null
}

function parseListQuery(url: string): RepositoryListQuery {
  const parameters = new URL(url).searchParams
  for (const key of parameters.keys()) {
    if (!listQueryKeys.has(key)) {
      validation(
        'repository_query_invalid',
        `Unsupported query parameter: ${key}`,
        `query.${key}`,
      )
    }
  }
  const cursor = oneValue(parameters, 'cursor')
  if (cursor !== null && (cursor.length < 1 || cursor.length > 500)) {
    validation(
      'repository_query_invalid',
      'cursor must contain between 1 and 500 characters',
      'query.cursor',
    )
  }
  const q = oneValue(parameters, 'q')
  if (q !== null && (q.trim().length < 1 || q.length > 200)) {
    validation(
      'repository_query_invalid',
      'q must contain between 1 and 200 characters',
      'query.q',
    )
  }
  const limitValue = oneValue(parameters, 'limit')
  const limit = limitValue === null ? 50 : Number(limitValue)
  if (!/^\d+$/u.test(limitValue ?? '50') || limit < 1 || limit > 100) {
    validation(
      'repository_query_invalid',
      'limit must be an integer between 1 and 100',
      'query.limit',
    )
  }
  const source = oneValue(parameters, 'source')
  if (source !== null && source !== 'manual' && source !== 'gitea') {
    validation(
      'repository_query_invalid',
      'source must be manual or gitea',
      'query.source',
    )
  }
  const archivedValue = oneValue(parameters, 'archived')
  if (
    archivedValue !== null &&
    archivedValue !== 'true' &&
    archivedValue !== 'false'
  ) {
    validation(
      'repository_query_invalid',
      'archived must be true or false',
      'query.archived',
    )
  }
  return {
    limit,
    ...(q !== null ? { q: q.trim() } : {}),
    ...(cursor !== null ? { cursor } : {}),
    ...(source !== null ? { source } : {}),
    ...(archivedValue !== null ? { archived: archivedValue === 'true' } : {}),
  }
}

function parseExportFormat(url: string): 'json' | 'yaml' {
  const parameters = new URL(url).searchParams
  for (const key of parameters.keys()) {
    if (key !== 'format') {
      validation(
        'repository_query_invalid',
        `Unsupported query parameter: ${key}`,
        `query.${key}`,
      )
    }
  }
  const format = oneValue(parameters, 'format') ?? 'yaml'
  if (format !== 'json' && format !== 'yaml') {
    validation(
      'repository_query_invalid',
      'format must be json or yaml',
      'query.format',
    )
  }
  return format
}

function assertRepositoryId(repositoryId: string): void {
  if (!uuidPattern.test(repositoryId)) {
    throw new RepositoryHttpError(
      404,
      'repository_not_found',
      'Repository not found',
    )
  }
}

function profileEnvelope(result: RepositoryProfileRevisionResult) {
  return {
    repositoryId: result.revision.repositoryId,
    revision: result.revision.revisionNumber,
    contentDigest: result.revision.contentDigest,
    createdAt: result.revision.createdAt,
    profile: result.revision.profile,
  }
}

function safeIssues(value: unknown): SafeDetail[] | undefined {
  if (!Array.isArray(value)) return undefined
  const issues = value.flatMap((issue): SafeDetail[] => {
    if (!plainObject(issue)) return []
    const path = typeof issue.path === 'string' ? issue.path : '/'
    const code = typeof issue.code === 'string' ? issue.code : 'invalid'
    const message =
      typeof issue.message === 'string' ? issue.message : 'Value is invalid'
    const remediation =
      typeof issue.remediation === 'string' ? issue.remediation : undefined
    return [
      {
        path,
        rule: code,
        message,
        ...(remediation ? { remediation } : {}),
      },
    ]
  })
  return issues.length ? issues : undefined
}

function applicationError(caught: unknown): {
  readonly code: string
  readonly message: string
  readonly details: Record<string, unknown>
} | null {
  if (caught === null || typeof caught !== 'object') return null
  const candidate = caught as Record<string, unknown>
  if (
    typeof candidate.code !== 'string' ||
    typeof candidate.message !== 'string'
  ) {
    return null
  }
  return {
    code: candidate.code,
    message: candidate.message,
    details: plainObject(candidate.details) ? candidate.details : {},
  }
}

function mappedError(caught: unknown, requestId: string): Response {
  if (caught instanceof RepositoryHttpError) {
    return errorResponse(
      caught.status,
      caught.code,
      caught.message,
      requestId,
      caught.details,
    )
  }
  if (caught instanceof RepositoryProfileImportError) {
    return errorResponse(
      422,
      'repository_profile_invalid',
      'Repository profile is invalid',
      requestId,
      safeIssues(caught.issues),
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
  if (application) {
    if (application.code === 'authentication_required') {
      return errorResponse(
        401,
        application.code,
        'Authentication required',
        requestId,
      )
    }
    if (application.code === 'workspace_access_denied') {
      return errorResponse(403, application.code, 'Access denied', requestId)
    }
    if (application.code === 'repository_not_found') {
      return errorResponse(
        404,
        application.code,
        'Repository not found',
        requestId,
      )
    }
    if (application.code === 'repository_profile_conflict') {
      const currentEtag =
        typeof application.details.currentEtag === 'string'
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
        'Repository profile changed; reload and review before saving',
        requestId,
        [
          {
            path: 'headers.if-match',
            rule: 'etag-conflict',
            message: 'The supplied profile ETag is stale',
            ...(currentEtag ? { currentEtag } : {}),
            ...(currentRevision ? { currentRevision } : {}),
            ...(recovery ? { recovery } : {}),
          },
        ],
      )
    }
    if (
      application.code === 'repository_profile_invalid' ||
      application.code === 'repository_input_invalid' ||
      application.code === 'repository_profile_etag_invalid' ||
      application.code === 'repository_cursor_invalid' ||
      application.code === 'repository_list_limit_invalid'
    ) {
      return errorResponse(
        422,
        application.code,
        application.message,
        requestId,
        safeIssues(application.details.issues),
      )
    }
  }
  return errorResponse(
    503,
    'repository_service_unavailable',
    'Repository service is temporarily unavailable',
    requestId,
  )
}

async function authenticated<T>(
  request: Request,
  dependencies: RepositoryRouteDependencies,
  operation: (actor: ActorContext) => Promise<T>,
): Promise<T> {
  const actor = await dependencies.resolveContext(request)
  return operation(actor)
}

async function mutationBoundary(
  request: Request,
  dependencies: RepositoryRouteDependencies,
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

export async function handleListRepositories(
  request: Request,
  dependencies: RepositoryRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  try {
    return Response.json(
      await authenticated(request, dependencies, (actor) =>
        dependencies.service.list(actor, parseListQuery(request.url)),
      ),
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}

export function handleCreateRepository(
  request: Request,
  dependencies: RepositoryRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return mutationBoundary(
    request,
    dependencies,
    requestId,
    async (safeRequest) => {
      try {
        const actor = await dependencies.resolveContext(safeRequest)
        const body = await parseCreateBody(safeRequest)
        const created = await dependencies.service.create(
          actor,
          body.displayName,
          body.initialProfile,
        )
        return Response.json(
          {
            repository: created.repository,
            currentProfile: profileEnvelope({
              revision: created.revision,
              etag: created.etag,
            }),
          },
          {
            status: 201,
            headers: { ETag: created.etag, 'Cache-Control': 'no-store' },
          },
        )
      } catch (caught) {
        return mappedError(caught, requestId)
      }
    },
  )
}

export async function handleGetRepository(
  request: Request,
  repositoryId: string,
  dependencies: RepositoryRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  try {
    return Response.json(
      await authenticated(request, dependencies, async (actor) => {
        assertRepositoryId(repositoryId)
        return dependencies.service.get(actor, repositoryId)
      }),
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}

export async function handleGetRepositoryProfile(
  request: Request,
  repositoryId: string,
  dependencies: RepositoryRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  try {
    const result = await authenticated(request, dependencies, async (actor) => {
      assertRepositoryId(repositoryId)
      return dependencies.service.getProfile(actor, repositoryId)
    })
    return Response.json(profileEnvelope(result), {
      headers: { ETag: result.etag, 'Cache-Control': 'no-store' },
    })
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}

export function handlePutRepositoryProfile(
  request: Request,
  repositoryId: string,
  dependencies: RepositoryRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return mutationBoundary(
    request,
    dependencies,
    requestId,
    async (safeRequest) => {
      try {
        const actor = await dependencies.resolveContext(safeRequest)
        assertRepositoryId(repositoryId)
        const expectedEtag = safeRequest.headers.get('if-match')
        if (expectedEtag === null) {
          throw new RepositoryHttpError(
            428,
            'repository_profile_precondition_required',
            'If-Match is required',
          )
        }
        const profileDraft = await parseProfileBody(safeRequest)
        const result = await dependencies.service.putProfile(
          actor,
          repositoryId,
          expectedEtag,
          profileDraft,
        )
        return Response.json(profileEnvelope(result), {
          status: result.created ? 201 : 200,
          headers: { ETag: result.etag, 'Cache-Control': 'no-store' },
        })
      } catch (caught) {
        return mappedError(caught, requestId)
      }
    },
  )
}

export async function handleExportRepositoryProfile(
  request: Request,
  repositoryId: string,
  dependencies: RepositoryRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  try {
    const result = await authenticated(request, dependencies, async (actor) => {
      assertRepositoryId(repositoryId)
      return dependencies.service.exportProfile(
        actor,
        repositoryId,
        parseExportFormat(request.url),
      )
    })
    const extension =
      result.contentType === 'application/json' ? 'json' : 'yaml'
    return new Response(result.body, {
      headers: {
        'Content-Type': result.contentType,
        'Content-Disposition': `attachment; filename="repository-profile.${extension}"`,
        ETag: result.etag,
        'Cache-Control': 'no-store',
      },
    })
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}
