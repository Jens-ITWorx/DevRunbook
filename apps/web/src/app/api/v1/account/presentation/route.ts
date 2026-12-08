import { z } from 'zod'

import { handleAuthRequest } from '../../../../../auth/csrf'
import {
  presentationModes,
  supportedLocales,
} from '../../../../../components/presentation/presentation-model'
import { resolveAuthenticatedWorkspaceContext } from '../../../../../server/authenticated-workspace-context'

export const dynamic = 'force-dynamic'

const requestSchema = z.strictObject({
  mode: z.enum(presentationModes),
  locale: z.enum(supportedLocales),
})

export function POST(request: Request) {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return handleAuthRequest(
    request,
    async () => {
      try {
        await resolveAuthenticatedWorkspaceContext(request)
        const preference = requestSchema.parse(await request.json())
        const secure = new URL(publicBaseUrl).protocol === 'https:'
        const response = new Response(null, { status: 204 })
        const suffix = `Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly${secure ? '; Secure' : ''}`
        response.headers.append(
          'Set-Cookie',
          `devrunbook_mode=${preference.mode}; ${suffix}`,
        )
        response.headers.append(
          'Set-Cookie',
          `devrunbook_locale=${preference.locale}; ${suffix}`,
        )
        return response
      } catch (error) {
        const code =
          error !== null && typeof error === 'object' && 'code' in error
            ? error.code
            : undefined
        return Response.json(
          { error: { code: 'presentation_preference_invalid' } },
          {
            status:
              code === 'authentication_required'
                ? 401
                : code === 'workspace_access_denied'
                  ? 403
                  : 422,
          },
        )
      }
    },
    publicBaseUrl,
  )
}
