import { simpleFlowEvents } from '@devrunbook/application'
import { z } from 'zod'

import { handleAuthRequest } from '../../../../../auth/csrf'
import { resolveAuthenticatedWorkspaceContext } from '../../../../../server/authenticated-workspace-context'
import { getProductMetricServer } from '../../../../../server/product-metrics'

export const dynamic = 'force-dynamic'

const requestSchema = z.strictObject({
  event: z.enum(simpleFlowEvents),
  taskSlug: z.string().max(100).optional(),
  durationMs: z.number().int().min(0).max(86_400_000).optional(),
})

export async function POST(request: Request) {
  const publicBaseUrl = process.env.PUBLIC_BASE_URL
  if (!publicBaseUrl) throw new Error('PUBLIC_BASE_URL is required')
  return handleAuthRequest(
    request,
    async () => {
      try {
        const actor = await resolveAuthenticatedWorkspaceContext(request)
        const parsed = requestSchema.parse(await request.json())
        await getProductMetricServer().record(actor, {
          event: parsed.event,
          ...(parsed.taskSlug === undefined
            ? {}
            : { taskSlug: parsed.taskSlug }),
          ...(parsed.durationMs === undefined
            ? {}
            : { durationMs: parsed.durationMs }),
        })
        return new Response(null, { status: 204 })
      } catch (error) {
        const code =
          error !== null && typeof error === 'object' && 'code' in error
            ? error.code
            : undefined
        return Response.json(
          {
            error: {
              code:
                code === 'authentication_required'
                  ? 'authentication_required'
                  : code === 'workspace_access_denied'
                    ? 'workspace_access_denied'
                    : 'product_metric_invalid',
              message: 'Product metric was not accepted',
            },
          },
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
