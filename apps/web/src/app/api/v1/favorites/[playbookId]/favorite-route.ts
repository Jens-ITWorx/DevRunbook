import type {
  ActorContext,
  PlaybookFavoriteMutation,
} from '@devrunbook/application'

import { handleAuthRequest } from '../../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../../server/authenticated-workspace-context'

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

export interface FavoriteRouteDependencies {
  readonly publicBaseUrl: string
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly mutate: (input: {
    readonly actor: Pick<ActorContext, 'userId' | 'workspaceId'>
    readonly playbookId: string
    readonly mutation: PlaybookFavoriteMutation
  }) => Promise<void>
}

function error(
  status: number,
  code: string,
  message: string,
  requestId: string,
) {
  return Response.json({ error: { code, message, requestId } }, { status })
}

function errorCode(value: unknown): unknown {
  return value !== null && typeof value === 'object' && 'code' in value
    ? value.code
    : undefined
}

export function handleFavoriteMutation(
  request: Request,
  playbookId: string,
  mutation: PlaybookFavoriteMutation,
  dependencies: FavoriteRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      if (
        sameOriginRequest.headers.get('origin') !==
        new URL(dependencies.publicBaseUrl).origin
      ) {
        return error(403, 'invalid_origin', 'Invalid request origin', requestId)
      }
      if (!uuidPattern.test(playbookId)) {
        return error(404, 'playbook_not_found', 'Playbook not found', requestId)
      }
      try {
        const actor = await dependencies.resolveContext(sameOriginRequest)
        await dependencies.mutate({ actor, playbookId, mutation })
        return new Response(null, { status: 204 })
      } catch (caught) {
        const code = errorCode(caught)
        if (
          caught instanceof AuthenticatedWorkspaceContextError &&
          code === 'authentication_required'
        ) {
          return error(
            401,
            'authentication_required',
            'Authentication required',
            requestId,
          )
        }
        if (
          caught instanceof AuthenticatedWorkspaceContextError &&
          code === 'workspace_access_denied'
        ) {
          return error(
            403,
            'workspace_access_denied',
            'Access denied',
            requestId,
          )
        }
        if (code === 'playbook_not_found') {
          return error(
            404,
            'playbook_not_found',
            'Playbook not found',
            requestId,
          )
        }
        return error(
          503,
          'favorite_service_unavailable',
          'Favorite service unavailable',
          requestId,
        )
      }
    },
    dependencies.publicBaseUrl,
    () => error(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}
