import { getAuth } from '@/auth/auth'
import { handleAuthRequest } from '@/auth/csrf'

export const dynamic = 'force-dynamic'

function handle(request: Request) {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) {
    return Response.json(
      { code: 'AUTH_UNAVAILABLE', message: 'Authentication is unavailable' },
      { status: 503 },
    )
  }
  return handleAuthRequest(request, getAuth().handler, publicBaseUrl)
}

export const GET = handle
export const POST = handle
export const PATCH = handle
export const PUT = handle
export const DELETE = handle
