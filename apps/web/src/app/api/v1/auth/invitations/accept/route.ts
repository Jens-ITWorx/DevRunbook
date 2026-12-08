import {
  createInvitation,
  consumeInvitation,
  resolveInvitationActor,
} from '../../../../../../server/invitations'
import {
  handleAcceptInvitation,
  type InvitationHttpDependencies,
} from '../../../invitations/invitation-http'

export const dynamic = 'force-dynamic'

function dependencies(): InvitationHttpDependencies {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return {
    publicBaseUrl,
    resolveActor: resolveInvitationActor,
    create: createInvitation,
    consume: consumeInvitation,
  }
}

export function POST(request: Request) {
  return handleAcceptInvitation(request, dependencies())
}
