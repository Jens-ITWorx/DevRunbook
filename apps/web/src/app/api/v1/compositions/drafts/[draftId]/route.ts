import {
  handleGetCompositionDraft,
  handlePatchCompositionDraft,
} from '../composition-draft-http'
import { compositionDraftRouteDependencies } from '../composition-draft-route-dependencies'

export const dynamic = 'force-dynamic'

export function GET(
  request: Request,
  context: { params: Promise<{ draftId: string }> },
) {
  return context.params.then(({ draftId }) =>
    handleGetCompositionDraft(
      request,
      draftId,
      compositionDraftRouteDependencies(),
    ),
  )
}

export function PATCH(
  request: Request,
  context: { params: Promise<{ draftId: string }> },
) {
  return context.params.then(({ draftId }) =>
    handlePatchCompositionDraft(
      request,
      draftId,
      compositionDraftRouteDependencies(),
    ),
  )
}
