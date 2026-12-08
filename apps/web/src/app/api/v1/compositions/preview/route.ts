import { handlePreviewComposition } from '../composition-http'
import { authoritativeCompositionRouteDependencies } from '../composition-route-dependencies'

export const dynamic = 'force-dynamic'

export function POST(request: Request) {
  return handlePreviewComposition(
    request,
    authoritativeCompositionRouteDependencies(),
  )
}
