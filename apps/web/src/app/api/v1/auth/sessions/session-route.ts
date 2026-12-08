import { handleAuthRequest } from '../../../../../auth/csrf'

interface SessionView {
  readonly id: string
  readonly createdAt: Date
  readonly lastSeenAt: Date
  readonly idleExpiresAt: Date
  readonly absoluteExpiresAt: Date
  readonly userAgentSummary: string | null
}

export interface SessionIdentity {
  readonly userId: string
  readonly sessionId: string
}

export interface SessionRouteDependencies {
  readonly publicBaseUrl: string
  readonly resolveIdentity: (
    headers: Headers,
  ) => Promise<SessionIdentity | null>
  readonly listActive: (userId: string) => Promise<readonly SessionView[]>
  readonly revokeOwned: (input: {
    readonly actorUserId: string
    readonly sessionId: string
    readonly requestId: string
  }) => Promise<boolean>
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
) {
  return Response.json({ error: { code, message, requestId } }, { status })
}

export async function handleListSessions(
  request: Request,
  dependencies: SessionRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  const identity = await dependencies.resolveIdentity(request.headers)
  if (!identity) {
    return errorResponse(
      401,
      'authentication_required',
      'Authentication is required',
      requestId,
    )
  }
  const sessions = await dependencies.listActive(identity.userId)
  return Response.json(
    sessions.map((session) => ({
      id: session.id,
      createdAt: session.createdAt.toISOString(),
      lastSeenAt: session.lastSeenAt.toISOString(),
      idleExpiresAt: session.idleExpiresAt.toISOString(),
      absoluteExpiresAt: session.absoluteExpiresAt.toISOString(),
      current: session.id === identity.sessionId,
      ...(session.userAgentSummary
        ? { userAgentSummary: session.userAgentSummary }
        : {}),
    })),
  )
}

export async function handleRevokeSession(
  request: Request,
  sessionId: string,
  dependencies: SessionRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      const identity = await dependencies.resolveIdentity(
        sameOriginRequest.headers,
      )
      if (!identity) {
        return errorResponse(
          401,
          'authentication_required',
          'Authentication is required',
          requestId,
        )
      }
      const revoked = await dependencies.revokeOwned({
        actorUserId: identity.userId,
        sessionId,
        requestId,
      })
      if (!revoked) {
        return errorResponse(
          404,
          'not_found',
          'Session was not found',
          requestId,
        )
      }
      return new Response(null, { status: 204 })
    },
    dependencies.publicBaseUrl,
    () =>
      errorResponse(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}
