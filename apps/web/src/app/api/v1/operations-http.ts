import type { JobState, OperationsActor } from '@devrunbook/application'

import { handleAuthRequest } from '../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../server/authenticated-workspace-context'
import type { OperationsServer } from '../../../server/operations'

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const states = new Set<JobState>([
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
])

export interface OperationsHttpDependencies {
  readonly publicBaseUrl: string
  readonly resolveContext: (request: Request) => Promise<OperationsActor>
  readonly service: OperationsServer
}

function error(
  status: number,
  code: string,
  message: string,
  requestId: string,
) {
  return Response.json({ error: { code, message, requestId } }, { status })
}

function code(value: unknown): unknown {
  return value !== null && typeof value === 'object' && 'code' in value
    ? value.code
    : undefined
}

function jsonJob(item: Awaited<ReturnType<OperationsServer['getJob']>>) {
  return item
    ? {
        ...item,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      }
    : null
}

async function withErrors(
  request: Request,
  dependencies: OperationsHttpDependencies,
  operation: (actor: OperationsActor) => Promise<Response>,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  try {
    return await operation(await dependencies.resolveContext(request))
  } catch (caught) {
    const errorCode = code(caught)
    if (
      caught instanceof AuthenticatedWorkspaceContextError &&
      errorCode === 'authentication_required'
    ) {
      return error(
        401,
        'authentication_required',
        'Authentication required',
        requestId,
      )
    }
    if (
      errorCode === 'workspace_access_denied' ||
      errorCode === 'operations_access_denied'
    ) {
      return error(403, 'operations_access_denied', 'Access denied', requestId)
    }
    if (errorCode === 'operations_job_not_found') {
      return error(404, 'operations_job_not_found', 'Job not found', requestId)
    }
    if (errorCode === 'operations_job_not_retryable') {
      return error(
        409,
        'operations_job_not_retryable',
        'Job is not retryable',
        requestId,
      )
    }
    if (
      errorCode === 'operations_cursor_invalid' ||
      errorCode === 'operations_limit_invalid'
    ) {
      return error(
        400,
        String(errorCode),
        'Invalid operations query',
        requestId,
      )
    }
    return error(
      503,
      'operations_unavailable',
      'Operations service unavailable',
      requestId,
    )
  }
}

export function handleListJobs(
  request: Request,
  dependencies: OperationsHttpDependencies,
): Promise<Response> {
  const url = new URL(request.url)
  const rawState = url.searchParams.get('state')
  const rawLimit = url.searchParams.get('limit')
  if (rawState && !states.has(rawState as JobState)) {
    return Promise.resolve(
      error(
        400,
        'operations_state_invalid',
        'Invalid job state',
        crypto.randomUUID(),
      ),
    )
  }
  return withErrors(request, dependencies, async (actor) => {
    const result = await dependencies.service.listJobs(actor, {
      ...(url.searchParams.get('cursor')
        ? { cursor: url.searchParams.get('cursor')! }
        : {}),
      ...(rawLimit ? { limit: Number(rawLimit) } : {}),
      ...(rawState ? { state: rawState as JobState } : {}),
    })
    return Response.json({
      items: result.items.map((item) => jsonJob(item)),
      nextCursor: result.nextCursor,
    })
  })
}

export function handleGetJob(
  request: Request,
  jobId: string,
  dependencies: OperationsHttpDependencies,
): Promise<Response> {
  if (!uuidPattern.test(jobId)) {
    return Promise.resolve(
      error(
        404,
        'operations_job_not_found',
        'Job not found',
        crypto.randomUUID(),
      ),
    )
  }
  return withErrors(request, dependencies, async (actor) => {
    const item = await dependencies.service.getJob(actor, jobId)
    return item
      ? Response.json(jsonJob(item))
      : error(
          404,
          'operations_job_not_found',
          'Job not found',
          crypto.randomUUID(),
        )
  })
}

export function handleRetryJob(
  request: Request,
  jobId: string,
  dependencies: OperationsHttpDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  if (!uuidPattern.test(jobId)) {
    return Promise.resolve(
      error(404, 'operations_job_not_found', 'Job not found', requestId),
    )
  }
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      if (
        sameOriginRequest.headers.get('origin') !==
        new URL(dependencies.publicBaseUrl).origin
      ) {
        return error(403, 'invalid_origin', 'Invalid request origin', requestId)
      }
      return withErrors(sameOriginRequest, dependencies, async (actor) => {
        await dependencies.service.retryJob(actor, jobId)
        return Response.json({ jobId }, { status: 202 })
      })
    },
    dependencies.publicBaseUrl,
    () => error(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}

export function handleListAuditEvents(
  request: Request,
  dependencies: OperationsHttpDependencies,
): Promise<Response> {
  const url = new URL(request.url)
  const rawLimit = url.searchParams.get('limit')
  return withErrors(request, dependencies, async (actor) => {
    const result = await dependencies.service.listAuditEvents(actor, {
      ...(url.searchParams.get('cursor')
        ? { cursor: url.searchParams.get('cursor')! }
        : {}),
      ...(rawLimit ? { limit: Number(rawLimit) } : {}),
      ...(url.searchParams.get('action')
        ? { action: url.searchParams.get('action')! }
        : {}),
      ...(url.searchParams.get('workspaceId')
        ? { workspaceId: url.searchParams.get('workspaceId')! }
        : {}),
    })
    return Response.json({
      items: result.items.map((item) => ({
        ...item,
        occurredAt: item.occurredAt.toISOString(),
      })),
      nextCursor: result.nextCursor,
    })
  })
}
