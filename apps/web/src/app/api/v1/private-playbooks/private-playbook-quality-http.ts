import type { ActorContext } from '@devrunbook/application'

import { handleAuthRequest } from '../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../server/authenticated-workspace-context'

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const semverPattern =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u

export interface PrivatePlaybookQualityHttpService {
  review(
    actor: ActorContext,
    versionId: string,
    expectedEtag: string,
    input: {
      readonly limitationsDocumented: boolean
      readonly unresolvedSafetyRegression: boolean
      readonly note: string
    },
  ): Promise<unknown>
  publishByIdentity(
    actor: ActorContext,
    playbookId: string,
    semanticVersion: string,
    expectedEtag: string,
    lifecycle: 'reviewed' | 'validated' | 'deprecated',
  ): Promise<{
    readonly version: {
      readonly playbookId: string
      readonly versionId: string
      readonly slug: string
      readonly semanticVersion: string
      readonly title: string
      readonly lifecycle: string
      readonly draftRevision: number
      readonly draftDigest: string
      readonly publishedAt: string | null
      readonly updatedAt: string
    }
    readonly etag: string
  }>
  nextVersion(
    actor: ActorContext,
    sourceVersionId: string,
    semanticVersion: string,
  ): Promise<{
    readonly draft: {
      readonly versionId: string
      readonly semanticVersion: string
      readonly slug: string
    }
    readonly etag: string
  }>
}

export interface PrivatePlaybookQualityRouteDependencies {
  readonly publicBaseUrl: string
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly service: PrivatePlaybookQualityHttpService
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
) {
  return Response.json(
    {
      error: {
        code,
        message,
        requestId,
        ...(details === undefined ? {} : { details }),
      },
    },
    { status, headers: { 'Cache-Control': 'no-store' } },
  )
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  if (
    request.headers.get('content-type')?.split(';', 1)[0]?.trim() !==
    'application/json'
  ) {
    throw Object.assign(new Error('Content-Type must be application/json'), {
      code: 'private_playbook_request_invalid',
    })
  }
  const declared = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > 16_384) {
    throw Object.assign(new Error('Request body is too large'), {
      code: 'private_playbook_request_too_large',
    })
  }
  if (!request.body)
    throw Object.assign(new Error('Request body is required'), {
      code: 'private_playbook_request_invalid',
    })
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 16_384) {
      await reader.cancel()
      throw Object.assign(new Error('Request body is too large'), {
        code: 'private_playbook_request_too_large',
      })
    }
    chunks.push(value)
  }
  const body = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON'), {
      code: 'private_playbook_request_invalid',
    })
  }
  if (!plainObject(parsed)) {
    throw Object.assign(new Error('Request body must be an object'), {
      code: 'private_playbook_request_invalid',
    })
  }
  return parsed
}

function applicationError(error: unknown) {
  return error !== null && typeof error === 'object' && 'code' in error
    ? {
        code: String(error.code),
        details:
          'details' in error && plainObject(error.details)
            ? error.details
            : undefined,
      }
    : null
}

function mappedError(error: unknown, requestId: string): Response {
  if (error instanceof AuthenticatedWorkspaceContextError) {
    return errorResponse(
      error.code === 'authentication_required' ? 401 : 403,
      error.code,
      error.code === 'authentication_required'
        ? 'Authentication required'
        : 'Access denied',
      requestId,
    )
  }
  const application = applicationError(error)
  if (application?.code === 'workspace_access_denied')
    return errorResponse(403, application.code, 'Access denied', requestId)
  if (application?.code === 'private_playbook_not_found')
    return errorResponse(
      404,
      application.code,
      'Private playbook not found',
      requestId,
    )
  if (application?.code === 'private_playbook_request_too_large')
    return errorResponse(
      413,
      application.code,
      'Request body is too large',
      requestId,
    )
  if (
    application?.code === 'private_playbook_quality_conflict' ||
    application?.code === 'private_playbook_publish_conflict' ||
    application?.code === 'private_playbook_published_immutable'
  ) {
    return errorResponse(
      409,
      application.code,
      'The draft changed; reload and review before continuing',
      requestId,
      application.details,
    )
  }
  if (
    application?.code === 'private_playbook_quality_evidence_insufficient' ||
    application?.code === 'private_playbook_changelog_required' ||
    application?.code === 'private_playbook_review_invalid' ||
    application?.code === 'private_playbook_version_invalid' ||
    application?.code === 'private_playbook_request_invalid' ||
    application?.code === 'private_playbook_etag_invalid'
  ) {
    return errorResponse(
      422,
      application.code,
      'Private playbook evidence or request is invalid',
      requestId,
      application.details,
    )
  }
  return errorResponse(
    503,
    'private_playbook_quality_unavailable',
    'Private playbook quality service is temporarily unavailable',
    requestId,
  )
}

export function handleCreateNextPrivatePlaybookVersion(
  request: Request,
  sourceVersionId: string,
  dependencies: PrivatePlaybookQualityRouteDependencies,
) {
  return mutation(request, dependencies, async (safeRequest, actor) => {
    if (!uuidPattern.test(sourceVersionId))
      throw Object.assign(new Error('Not found'), {
        code: 'private_playbook_not_found',
      })
    const body = await jsonBody(safeRequest)
    if (
      Object.keys(body).join(',') !== 'semanticVersion' ||
      typeof body.semanticVersion !== 'string'
    ) {
      throw Object.assign(new Error('Version request is invalid'), {
        code: 'private_playbook_request_invalid',
      })
    }
    const result = await dependencies.service.nextVersion(
      actor,
      sourceVersionId,
      body.semanticVersion,
    )
    return Response.json(
      {
        versionId: result.draft.versionId,
        semanticVersion: result.draft.semanticVersion,
        slug: result.draft.slug,
      },
      {
        status: 201,
        headers: {
          ETag: result.etag,
          Location: `/api/v1/private-playbooks/${encodeURIComponent(result.draft.versionId)}`,
          'Cache-Control': 'no-store',
        },
      },
    )
  })
}

function mutation(
  request: Request,
  dependencies: PrivatePlaybookQualityRouteDependencies,
  operation: (request: Request, actor: ActorContext) => Promise<Response>,
) {
  const requestId = crypto.randomUUID()
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      try {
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
        const actor = await dependencies.resolveContext(sameOriginRequest)
        return await operation(sameOriginRequest, actor)
      } catch (error) {
        return mappedError(error, requestId)
      }
    },
    dependencies.publicBaseUrl,
    () =>
      errorResponse(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}

function expectedEtag(request: Request): string {
  const value = request.headers.get('if-match')
  if (!value)
    throw Object.assign(new Error('If-Match is required'), {
      code: 'private_playbook_etag_invalid',
    })
  return value
}

export function handleReviewPrivatePlaybook(
  request: Request,
  versionId: string,
  dependencies: PrivatePlaybookQualityRouteDependencies,
) {
  return mutation(request, dependencies, async (safeRequest, actor) => {
    if (!uuidPattern.test(versionId))
      throw Object.assign(new Error('Not found'), {
        code: 'private_playbook_not_found',
      })
    const body = await jsonBody(safeRequest)
    if (
      Object.keys(body).sort().join(',') !==
        'limitationsDocumented,note,unresolvedSafetyRegression' ||
      typeof body.limitationsDocumented !== 'boolean' ||
      typeof body.unresolvedSafetyRegression !== 'boolean' ||
      typeof body.note !== 'string'
    ) {
      throw Object.assign(new Error('Review request is invalid'), {
        code: 'private_playbook_request_invalid',
      })
    }
    const result = await dependencies.service.review(
      actor,
      versionId,
      expectedEtag(safeRequest),
      {
        limitationsDocumented: body.limitationsDocumented,
        unresolvedSafetyRegression: body.unresolvedSafetyRegression,
        note: body.note,
      },
    )
    return Response.json(result, {
      headers: { 'Cache-Control': 'no-store' },
    })
  })
}

export function handlePublishPrivatePlaybook(
  request: Request,
  playbookId: string,
  semanticVersion: string,
  dependencies: PrivatePlaybookQualityRouteDependencies,
) {
  return mutation(request, dependencies, async (safeRequest, actor) => {
    if (!uuidPattern.test(playbookId) || !semverPattern.test(semanticVersion))
      throw Object.assign(new Error('Not found'), {
        code: 'private_playbook_not_found',
      })
    const body = await jsonBody(safeRequest)
    if (
      Object.keys(body).join(',') !== 'lifecycle' ||
      (body.lifecycle !== 'reviewed' &&
        body.lifecycle !== 'validated' &&
        body.lifecycle !== 'deprecated')
    ) {
      throw Object.assign(new Error('Publication request is invalid'), {
        code: 'private_playbook_request_invalid',
      })
    }
    const result = await dependencies.service.publishByIdentity(
      actor,
      playbookId,
      semanticVersion,
      expectedEtag(safeRequest),
      body.lifecycle,
    )
    return Response.json(
      {
        playbookId: result.version.playbookId,
        versionId: result.version.versionId,
        slug: result.version.slug,
        semanticVersion: result.version.semanticVersion,
        title: result.version.title,
        lifecycle: result.version.lifecycle,
        draftRevision: result.version.draftRevision,
        draftDigest: result.version.draftDigest,
        publishedAt: result.version.publishedAt,
        updatedAt: result.version.updatedAt,
      },
      {
        headers: { ETag: result.etag, 'Cache-Control': 'no-store' },
      },
    )
  })
}
