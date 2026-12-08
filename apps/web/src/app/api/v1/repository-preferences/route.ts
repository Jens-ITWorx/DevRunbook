import { z } from 'zod'

import { handleAuthRequest } from '../../../../auth/csrf'
import { resolveAuthenticatedWorkspaceContext } from '../../../../server/authenticated-workspace-context'
import { getRepositoryPreferenceServer } from '../../../../server/repository-preferences'

export const dynamic = 'force-dynamic'

const patchSchema = z.strictObject({
  repositoryId: z.uuid(),
  favorite: z.boolean().optional(),
  markUsed: z.boolean().optional(),
})

function publicBaseUrl(): string {
  const value = process.env.PUBLIC_BASE_URL
  if (!value) throw new Error('PUBLIC_BASE_URL is required')
  return value
}

function errorResponse(error: unknown): Response {
  const code =
    error !== null && typeof error === 'object' && 'code' in error
      ? error.code
      : undefined
  const status =
    code === 'authentication_required'
      ? 401
      : code === 'workspace_access_denied'
        ? 403
        : code === 'repository_preference_not_found'
          ? 404
          : 422
  return Response.json(
    {
      error: {
        code:
          typeof code === 'string' &&
          [
            'authentication_required',
            'workspace_access_denied',
            'repository_preference_not_found',
          ].includes(code)
            ? code
            : 'repository_preference_invalid',
        message: 'Repository preference was not accepted',
      },
    },
    { status },
  )
}

export function GET(request: Request) {
  return handleAuthRequest(
    request,
    async () => {
      try {
        const actor = await resolveAuthenticatedWorkspaceContext(request)
        const items = await getRepositoryPreferenceServer().list(actor)
        return Response.json({
          items: items.map((item) => ({
            ...item,
            lastUsedAt: item.lastUsedAt?.toISOString() ?? null,
          })),
        })
      } catch (error) {
        return errorResponse(error)
      }
    },
    publicBaseUrl(),
  )
}

export function PATCH(request: Request) {
  return handleAuthRequest(
    request,
    async () => {
      try {
        const actor = await resolveAuthenticatedWorkspaceContext(request)
        const parsed = patchSchema.parse(await request.json())
        await getRepositoryPreferenceServer().set(actor, {
          repositoryId: parsed.repositoryId,
          ...(parsed.favorite === undefined
            ? {}
            : { favorite: parsed.favorite }),
          ...(parsed.markUsed === undefined
            ? {}
            : { markUsed: parsed.markUsed }),
        })
        return new Response(null, { status: 204 })
      } catch (error) {
        return errorResponse(error)
      }
    },
    publicBaseUrl(),
  )
}
