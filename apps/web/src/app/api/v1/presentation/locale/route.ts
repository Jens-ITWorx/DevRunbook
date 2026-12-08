import { z } from 'zod'

import { handleAuthRequest } from '../../../../../auth/csrf'
import { supportedLocales } from '../../../../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

const requestSchema = z.strictObject({ locale: z.enum(supportedLocales) })

export function POST(request: Request) {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return handleAuthRequest(
    request,
    async () => {
      try {
        const { locale } = requestSchema.parse(await request.json())
        const secure = new URL(publicBaseUrl).protocol === 'https:'
        return new Response(null, {
          status: 204,
          headers: {
            'Set-Cookie': `devrunbook_locale=${locale}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly${secure ? '; Secure' : ''}`,
          },
        })
      } catch {
        return Response.json(
          { error: { code: 'locale_preference_invalid' } },
          { status: 422 },
        )
      }
    },
    publicBaseUrl,
  )
}
