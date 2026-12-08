import type {
  ActorContext,
  InvitationInstanceRole,
  InvitationWorkspaceRole,
} from '@devrunbook/application'

import { handleAuthRequest } from '../../../../auth/csrf'

const maximumBodyBytes = 8_192
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const tokenPattern = /^[A-Za-z0-9_-]{32,512}$/u

export interface InvitationHttpDependencies {
  readonly publicBaseUrl: string
  readonly resolveActor: (request: Request) => Promise<ActorContext>
  readonly create: (input: {
    readonly actor: ActorContext
    readonly email: string
    readonly instanceRole: InvitationInstanceRole
    readonly workspaceId: string | null
    readonly workspaceRole: InvitationWorkspaceRole | null
  }) => Promise<{
    readonly id: string
    readonly email: string
    readonly expiresAt: Date
    readonly inviteUrl: string
  }>
  readonly consume: (input: {
    readonly rawToken: string
    readonly displayName: string
    readonly password: string
  }) => Promise<boolean>
}

function error(
  status: number,
  code: string,
  message: string,
  requestId: string,
) {
  return Response.json({ error: { code, message, requestId } }, { status })
}

async function readJson(
  request: Request,
): Promise<Record<string, unknown> | null> {
  if (
    request.headers.get('content-type')?.split(';', 1)[0]?.trim() !==
    'application/json'
  )
    return null
  const declared = request.headers.get('content-length')
  if (declared !== null && Number(declared) > maximumBodyBytes) return null
  if (!request.body) return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > maximumBodyBytes) {
        await reader.cancel()
        return null
      }
      text += decoder.decode(chunk.value, { stream: true })
    }
    text += decoder.decode()
  } finally {
    reader.releaseLock()
  }
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function parseCreate(body: Record<string, unknown> | null) {
  if (!body) return null
  const allowed = new Set([
    'email',
    'instanceRole',
    'workspaceId',
    'workspaceRole',
  ])
  if (Object.keys(body).some((key) => !allowed.has(key))) return null
  if (
    typeof body.email !== 'string' ||
    body.email.length > 320 ||
    !emailPattern.test(body.email) ||
    (body.instanceRole !== 'instance_admin' && body.instanceRole !== 'user')
  )
    return null
  const workspaceId = body.workspaceId ?? null
  const workspaceRole = body.workspaceRole ?? null
  if (
    (workspaceId !== null &&
      (typeof workspaceId !== 'string' || !uuidPattern.test(workspaceId))) ||
    (workspaceRole !== null &&
      !['owner', 'editor', 'viewer'].includes(String(workspaceRole))) ||
    (workspaceId === null) !== (workspaceRole === null)
  )
    return null
  return {
    email: body.email,
    instanceRole: body.instanceRole as InvitationInstanceRole,
    workspaceId: workspaceId as string | null,
    workspaceRole: workspaceRole as InvitationWorkspaceRole | null,
  }
}

function parseAccept(body: Record<string, unknown> | null) {
  if (
    !body ||
    Object.keys(body).sort().join(',') !==
      'displayName,password,passwordConfirmation,token'
  )
    return null
  if (
    typeof body.token !== 'string' ||
    !tokenPattern.test(body.token) ||
    typeof body.displayName !== 'string' ||
    body.displayName.trim().length < 1 ||
    body.displayName.length > 120 ||
    typeof body.password !== 'string' ||
    body.password.length < 12 ||
    body.password.length > 128 ||
    body.passwordConfirmation !== body.password
  )
    return null
  return {
    rawToken: body.token,
    displayName: body.displayName.trim(),
    password: body.password,
  }
}

export function handleCreateInvitation(
  request: Request,
  dependencies: InvitationHttpDependencies,
) {
  const requestId = crypto.randomUUID()
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      try {
        const actor = await dependencies.resolveActor(sameOriginRequest)
        if (
          !['instance_owner', 'instance_admin'].includes(actor.instanceRole)
        ) {
          return error(
            403,
            'instance_administration_denied',
            'Instance administration is not permitted',
            requestId,
          )
        }
        const parsed = parseCreate(await readJson(sameOriginRequest))
        if (!parsed)
          return error(
            422,
            'validation_failed',
            'Invitation input is invalid',
            requestId,
          )
        const invitation = await dependencies.create({ actor, ...parsed })
        return Response.json(
          { ...invitation, expiresAt: invitation.expiresAt.toISOString() },
          { status: 201 },
        )
      } catch {
        return error(
          409,
          'invitation_unavailable',
          'Invitation could not be created',
          requestId,
        )
      }
    },
    dependencies.publicBaseUrl,
    () => error(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}

export function handleAcceptInvitation(
  request: Request,
  dependencies: InvitationHttpDependencies,
) {
  const requestId = crypto.randomUUID()
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      const parsed = parseAccept(await readJson(sameOriginRequest))
      if (!parsed)
        return error(
          400,
          'invitation_failed',
          'The invitation is invalid or expired',
          requestId,
        )
      try {
        if (!(await dependencies.consume(parsed))) {
          return error(
            400,
            'invitation_failed',
            'The invitation is invalid or expired',
            requestId,
          )
        }
        return Response.json({ success: true })
      } catch {
        return error(
          400,
          'invitation_failed',
          'The invitation is invalid or expired',
          requestId,
        )
      }
    },
    dependencies.publicBaseUrl,
    () => error(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}
