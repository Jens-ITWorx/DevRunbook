import type { ActorContext } from '@devrunbook/application'

import { handleAuthRequest } from '../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../server/authenticated-workspace-context'

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

export interface RepositoryRefreshService {
  refreshRepository(
    actor: ActorContext,
    repositoryId: string,
    idempotencyKey: string,
  ): Promise<unknown>
  refreshAllRepositories(
    actor: ActorContext,
    idempotencyKey: string,
  ): Promise<unknown>
}

export interface RepositoryRefreshDependencies {
  readonly publicBaseUrl: string
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly service: RepositoryRefreshService
}

function response(status: number, code: string, message: string) {
  return Response.json(
    { error: { code, message, requestId: crypto.randomUUID() } },
    { status, headers: { 'Cache-Control': 'no-store' } },
  )
}

function key(request: Request): string | null {
  const value = request.headers.get('idempotency-key')?.trim() ?? ''
  return value.length >= 1 && value.length <= 128 ? value : null
}

function mapped(error: unknown): Response {
  if (error instanceof AuthenticatedWorkspaceContextError) {
    return response(
      error.code === 'authentication_required' ? 401 : 403,
      error.code,
      error.code === 'authentication_required'
        ? 'Authentication required'
        : 'Access denied',
    )
  }
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String(error.code)
      : 'repository_refresh_unavailable'
  if (code === 'workspace_access_denied')
    return response(403, code, 'Access denied')
  if (code === 'repository_not_found')
    return response(404, code, 'Repository not found')
  if (code === 'gitea_integration_disabled')
    return response(409, code, 'The Gitea integration is disabled')
  return response(
    503,
    'repository_refresh_unavailable',
    'Repository refresh is temporarily unavailable',
  )
}

export function handleRepositoryRefresh(
  request: Request,
  repositoryId: string | null,
  dependencies: RepositoryRefreshDependencies,
) {
  return handleAuthRequest(
    request,
    async (safeRequest) => {
      if (safeRequest.method !== 'POST')
        return response(405, 'method_not_allowed', 'Method not allowed')
      if (repositoryId !== null && !uuidPattern.test(repositoryId))
        return response(404, 'repository_not_found', 'Repository not found')
      const idempotencyKey = key(safeRequest)
      if (!idempotencyKey)
        return response(
          422,
          'idempotency_key_invalid',
          'Idempotency-Key must contain 1 to 128 characters',
        )
      try {
        const actor = await dependencies.resolveContext(safeRequest)
        const result =
          repositoryId === null
            ? await dependencies.service.refreshAllRepositories(
                actor,
                idempotencyKey,
              )
            : await dependencies.service.refreshRepository(
                actor,
                repositoryId,
                idempotencyKey,
              )
        return Response.json(result, {
          status: 202,
          headers: { 'Cache-Control': 'no-store' },
        })
      } catch (error) {
        return mapped(error)
      }
    },
    dependencies.publicBaseUrl,
    () => response(403, 'invalid_origin', 'Invalid request origin'),
  )
}
