import { createPasswordResetService } from '@/server/password-reset-service'

import { handlePasswordResetPost } from './password-reset-route'

export const dynamic = 'force-dynamic'

export function POST(request: Request) {
  const service = createPasswordResetService(process.env)
  if (!service) {
    return Response.json(
      {
        code: 'PASSWORD_RESET_UNAVAILABLE',
        message: 'Password reset is unavailable.',
      },
      { status: 503 },
    )
  }
  return handlePasswordResetPost(request, service)
}
