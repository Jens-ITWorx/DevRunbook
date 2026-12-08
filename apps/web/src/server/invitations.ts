import {
  acceptInvitation,
  isInvitationConsumable,
  issueInvitation,
  TokenDigester,
  type ActorContext,
  type InvitationInstanceRole,
  type InvitationWorkspaceRole,
} from '@devrunbook/application'
import { DrizzleInvitationStore } from '@devrunbook/db'

import { hashDevRunbookPassword } from '../auth/password-hash'
import { resolveAuthenticatedWorkspaceContext } from './authenticated-workspace-context'

function dependencies() {
  const secret = process.env.SESSION_SECRET
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!secret || secret.length < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 characters')
  }
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return {
    store: new DrizzleInvitationStore(),
    digester: new TokenDigester(Buffer.from(secret, 'utf8')),
    publicBaseUrl,
  }
}

export async function createInvitation(input: {
  readonly actor: ActorContext
  readonly email: string
  readonly instanceRole: InvitationInstanceRole
  readonly workspaceId: string | null
  readonly workspaceRole: InvitationWorkspaceRole | null
}) {
  if (
    !['instance_owner', 'instance_admin'].includes(input.actor.instanceRole)
  ) {
    throw new Error('instance_administration_denied')
  }
  return issueInvitation(dependencies(), {
    actorUserId: input.actor.userId,
    email: input.email,
    instanceRole: input.instanceRole,
    workspaceId: input.workspaceId,
    workspaceRole: input.workspaceRole,
  })
}

export function resolveInvitationActor(request: Request) {
  return resolveAuthenticatedWorkspaceContext(request)
}

export async function consumeInvitation(input: {
  readonly rawToken: string
  readonly displayName: string
  readonly password: string
}) {
  const invitationDependencies = dependencies()
  if (!(await isInvitationConsumable(invitationDependencies, input.rawToken))) {
    return false
  }
  const passwordHash = await hashDevRunbookPassword(input.password)
  await acceptInvitation(invitationDependencies, {
    rawToken: input.rawToken,
    displayName: input.displayName,
    passwordHash,
  })
  return true
}
