import { handleCreateCompositionDraft } from './composition-draft-http'
import { compositionDraftRouteDependencies } from './composition-draft-route-dependencies'

export const dynamic = 'force-dynamic'

export function POST(request: Request) {
  return handleCreateCompositionDraft(
    request,
    compositionDraftRouteDependencies(),
  )
}
