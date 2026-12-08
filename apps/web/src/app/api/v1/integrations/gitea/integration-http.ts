import type {
  ActorContext,
  ExternalGiteaRepositoryPage,
  GiteaProbeResult,
  SafeGiteaIntegration,
} from '@devrunbook/application'

import { handleAuthRequest } from '../../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../../server/authenticated-workspace-context'

const maximumJsonBytes = 16_384
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

export interface GiteaIntegrationHttpService {
  list(actor: ActorContext): Promise<readonly SafeGiteaIntegration[]>
  get(actor: ActorContext, integrationId: string): Promise<SafeGiteaIntegration>
  create(
    actor: ActorContext,
    input: {
      readonly displayName: string
      readonly baseUrl: string
      readonly token: string
      readonly allowPrivateHttp?: boolean
      readonly requestTimeoutMs?: number
    },
  ): Promise<SafeGiteaIntegration>
  test(actor: ActorContext, integrationId: string): Promise<GiteaProbeResult>
  discover(
    actor: ActorContext,
    integrationId: string,
    query: { readonly cursor: string | null; readonly limit: number },
  ): Promise<ExternalGiteaRepositoryPage>
  importRepository?(
    actor: ActorContext,
    integrationId: string,
    externalId: string,
  ): Promise<{
    readonly repositoryId: string
    readonly snapshotId: string
    readonly jobId: string
  }>
  rotate(
    actor: ActorContext,
    integrationId: string,
    token: string,
  ): Promise<SafeGiteaIntegration>
  delete(actor: ActorContext, integrationId: string): Promise<void>
}

export interface GiteaIntegrationRouteDependencies {
  readonly publicBaseUrl: string
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly service: GiteaIntegrationHttpService
}

class GiteaHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly path?: string,
  ) {
    super(message)
  }
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  path?: string,
) {
  return Response.json(
    {
      error: {
        code,
        message,
        requestId,
        ...(path
          ? {
              details: [
                {
                  path,
                  rule: code,
                  message,
                },
              ],
            }
          : {}),
      },
    },
    { status, headers: { 'Cache-Control': 'no-store' } },
  )
}

function invalid(code: string, message: string, path: string): never {
  throw new GiteaHttpError(422, code, message, path)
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

async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (mediaType(request) !== 'application/json') {
    throw new GiteaHttpError(
      415,
      'content_type_unsupported',
      'This endpoint requires application/json',
      'headers.content-type',
    )
  }
  const declared = request.headers.get('content-length')
  if (
    declared !== null &&
    (!/^\d+$/u.test(declared) || Number(declared) > maximumJsonBytes)
  ) {
    throw new GiteaHttpError(
      413,
      'request_too_large',
      `Request body must not exceed ${maximumJsonBytes} bytes`,
      '/',
    )
  }
  if (!request.body)
    invalid('request_body_required', 'Request body is required', '/')
  const reader = request.body!.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > maximumJsonBytes) {
      await reader.cancel()
      throw new GiteaHttpError(
        413,
        'request_too_large',
        `Request body must not exceed ${maximumJsonBytes} bytes`,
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
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    invalid(
      'request_json_invalid',
      'Request body must be valid UTF-8 JSON',
      '/',
    )
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    Object.getPrototypeOf(parsed) !== Object.prototype
  ) {
    invalid('request_json_invalid', 'Request body must be a JSON object', '/')
  }
  return parsed as Record<string, unknown>
}

function exactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): void {
  const allowed = new Set([...required, ...optional])
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      invalid(
        'request_field_unsupported',
        `Unsupported request field: ${key}`,
        `/${key}`,
      )
    }
  }
  for (const key of required) {
    if (!(key in value))
      invalid('request_field_required', `${key} is required`, `/${key}`)
  }
}

function createInput(value: Record<string, unknown>) {
  exactKeys(
    value,
    ['displayName', 'baseUrl', 'token'],
    ['allowPrivateHttp', 'requestTimeoutMs'],
  )
  if (typeof value.displayName !== 'string')
    invalid(
      'request_field_invalid',
      'displayName must be a string',
      '/displayName',
    )
  if (typeof value.baseUrl !== 'string')
    invalid('request_field_invalid', 'baseUrl must be a string', '/baseUrl')
  if (typeof value.token !== 'string')
    invalid('request_field_invalid', 'token must be a string', '/token')
  if (
    value.allowPrivateHttp !== undefined &&
    typeof value.allowPrivateHttp !== 'boolean'
  ) {
    invalid(
      'request_field_invalid',
      'allowPrivateHttp must be a boolean',
      '/allowPrivateHttp',
    )
  }
  if (
    value.requestTimeoutMs !== undefined &&
    typeof value.requestTimeoutMs !== 'number'
  ) {
    invalid(
      'request_field_invalid',
      'requestTimeoutMs must be a number',
      '/requestTimeoutMs',
    )
  }
  return {
    displayName: value.displayName,
    baseUrl: value.baseUrl,
    token: value.token,
    ...(value.allowPrivateHttp === undefined
      ? {}
      : { allowPrivateHttp: value.allowPrivateHttp }),
    ...(value.requestTimeoutMs === undefined
      ? {}
      : { requestTimeoutMs: value.requestTimeoutMs }),
  }
}

function rotateInput(value: Record<string, unknown>): string {
  exactKeys(value, ['token'])
  if (typeof value.token !== 'string')
    invalid('request_field_invalid', 'token must be a string', '/token')
  return value.token
}

function repositoryImportInput(value: Record<string, unknown>): string {
  exactKeys(value, ['externalId'])
  if (
    typeof value.externalId !== 'string' ||
    value.externalId.length < 1 ||
    value.externalId.length > 255
  ) {
    invalid(
      'request_field_invalid',
      'externalId must contain 1 to 255 characters',
      '/externalId',
    )
  }
  return value.externalId
}

function assertId(value: string): void {
  if (!uuidPattern.test(value)) {
    throw new GiteaHttpError(
      404,
      'gitea_integration_not_found',
      'Gitea integration not found',
    )
  }
}

function safeIntegration(value: SafeGiteaIntegration) {
  return {
    id: value.id,
    type: 'gitea' as const,
    displayName: value.displayName,
    baseUrl: value.baseUrl,
    status: value.status,
    capabilities: value.capabilities,
    serverVersion: value.serverVersion,
    remoteIdentity: value.remoteIdentity,
    healthCode: value.healthCode,
    lastCheckedAt: value.lastCheckedAt,
    secretLastFour: value.secretLastFour,
  }
}

function applicationError(
  value: unknown,
): { code: string; message: string } | null {
  if (value === null || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  return typeof item.code === 'string' && typeof item.message === 'string'
    ? { code: item.code, message: item.message }
    : null
}

function mappedError(caught: unknown, requestId: string): Response {
  if (caught instanceof GiteaHttpError) {
    return errorResponse(
      caught.status,
      caught.code,
      caught.message,
      requestId,
      caught.path,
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
  if (application?.code === 'authentication_required')
    return errorResponse(
      401,
      application.code,
      'Authentication required',
      requestId,
    )
  if (application?.code === 'workspace_access_denied')
    return errorResponse(403, application.code, 'Access denied', requestId)
  if (application?.code === 'gitea_integration_not_found')
    return errorResponse(
      404,
      application.code,
      'Gitea integration not found',
      requestId,
    )
  if (application?.code === 'gitea_repository_not_found')
    return errorResponse(
      404,
      application.code,
      'Gitea repository not found',
      requestId,
    )
  if (application?.code === 'gitea_integration_disabled')
    return errorResponse(
      409,
      application.code,
      'The Gitea integration is disabled',
      requestId,
    )
  if (application?.code === 'gitea_integration_invalid')
    return errorResponse(422, application.code, application.message, requestId)
  if (application?.code === 'gitea_connection_failed')
    return errorResponse(
      422,
      application.code,
      'The Gitea connection could not be verified',
      requestId,
    )
  return errorResponse(
    503,
    'gitea_service_unavailable',
    'Gitea integration service is temporarily unavailable',
    requestId,
  )
}

async function actor(
  request: Request,
  dependencies: GiteaIntegrationRouteDependencies,
): Promise<ActorContext> {
  return dependencies.resolveContext(request)
}

function mutation(
  request: Request,
  dependencies: GiteaIntegrationRouteDependencies,
  requestId: string,
  operation: (request: Request) => Promise<Response>,
) {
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

export async function handleListGiteaIntegrations(
  request: Request,
  dependencies: GiteaIntegrationRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  try {
    const result = await dependencies.service.list(
      await actor(request, dependencies),
    )
    return Response.json(result.map(safeIntegration), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}

export function handleCreateGiteaIntegration(
  request: Request,
  dependencies: GiteaIntegrationRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return mutation(request, dependencies, requestId, async (safeRequest) => {
    try {
      const result = await dependencies.service.create(
        await actor(safeRequest, dependencies),
        createInput(await readJson(safeRequest)),
      )
      return Response.json(safeIntegration(result), {
        status: 201,
        headers: { 'Cache-Control': 'no-store' },
      })
    } catch (caught) {
      return mappedError(caught, requestId)
    }
  })
}

export async function handleGetGiteaIntegration(
  request: Request,
  integrationId: string,
  dependencies: GiteaIntegrationRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  try {
    assertId(integrationId)
    return Response.json(
      safeIntegration(
        await dependencies.service.get(
          await actor(request, dependencies),
          integrationId,
        ),
      ),
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}

export function handleTestGiteaIntegration(
  request: Request,
  integrationId: string,
  dependencies: GiteaIntegrationRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return mutation(request, dependencies, requestId, async (safeRequest) => {
    try {
      assertId(integrationId)
      const result = await dependencies.service.test(
        await actor(safeRequest, dependencies),
        integrationId,
      )
      return Response.json({
        status: result.status,
        serverVersion: result.serverVersion,
        capabilities: result.capabilities,
        healthCode: result.healthCode,
        warnings: result.warnings,
      })
    } catch (caught) {
      return mappedError(caught, requestId)
    }
  })
}

export async function handleDiscoverGiteaRepositories(
  request: Request,
  integrationId: string,
  dependencies: GiteaIntegrationRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  try {
    assertId(integrationId)
    const parameters = new URL(request.url).searchParams
    for (const key of parameters.keys()) {
      if (key !== 'cursor' && key !== 'limit')
        invalid(
          'gitea_query_invalid',
          `Unsupported query parameter: ${key}`,
          `query.${key}`,
        )
    }
    if (
      parameters.getAll('cursor').length > 1 ||
      parameters.getAll('limit').length > 1
    )
      invalid(
        'gitea_query_invalid',
        'Query parameters may be supplied once',
        'query',
      )
    const cursor = parameters.get('cursor')
    if (cursor !== null && (cursor.length === 0 || cursor.length > 500))
      invalid(
        'gitea_query_invalid',
        'cursor must contain 1 to 500 characters',
        'query.cursor',
      )
    const rawLimit = parameters.get('limit') ?? '50'
    if (
      !/^\d+$/u.test(rawLimit) ||
      Number(rawLimit) < 1 ||
      Number(rawLimit) > 100
    )
      invalid(
        'gitea_query_invalid',
        'limit must be an integer from 1 through 100',
        'query.limit',
      )
    const result = await dependencies.service.discover(
      await actor(request, dependencies),
      integrationId,
      { cursor, limit: Number(rawLimit) },
    )
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}

export function handleRotateGiteaSecret(
  request: Request,
  integrationId: string,
  dependencies: GiteaIntegrationRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return mutation(request, dependencies, requestId, async (safeRequest) => {
    try {
      assertId(integrationId)
      const result = await dependencies.service.rotate(
        await actor(safeRequest, dependencies),
        integrationId,
        rotateInput(await readJson(safeRequest)),
      )
      return Response.json(safeIntegration(result), {
        headers: { 'Cache-Control': 'no-store' },
      })
    } catch (caught) {
      return mappedError(caught, requestId)
    }
  })
}

export function handleDeleteGiteaIntegration(
  request: Request,
  integrationId: string,
  dependencies: GiteaIntegrationRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return mutation(request, dependencies, requestId, async (safeRequest) => {
    try {
      assertId(integrationId)
      await dependencies.service.delete(
        await actor(safeRequest, dependencies),
        integrationId,
      )
      return new Response(null, { status: 204 })
    } catch (caught) {
      return mappedError(caught, requestId)
    }
  })
}

export function handleImportGiteaRepository(
  request: Request,
  integrationId: string,
  dependencies: GiteaIntegrationRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return mutation(request, dependencies, requestId, async (safeRequest) => {
    try {
      assertId(integrationId)
      if (!dependencies.service.importRepository) {
        throw new GiteaHttpError(
          503,
          'gitea_service_unavailable',
          'Gitea repository import is temporarily unavailable',
        )
      }
      const result = await dependencies.service.importRepository(
        await actor(safeRequest, dependencies),
        integrationId,
        repositoryImportInput(await readJson(safeRequest)),
      )
      return Response.json(
        {
          repositoryId: result.repositoryId,
          snapshotId: result.snapshotId,
          jobId: result.jobId,
        },
        {
          status: 202,
          headers: { 'Cache-Control': 'no-store' },
        },
      )
    } catch (caught) {
      return mappedError(caught, requestId)
    }
  })
}
