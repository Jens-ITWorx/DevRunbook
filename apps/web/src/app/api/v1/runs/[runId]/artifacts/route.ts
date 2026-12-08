import { handleCreateGeneratedArtifact } from '../../../artifacts/artifact-http'
import { generatedArtifactRouteDependencies } from '../../../artifacts/artifact-route-dependencies'

export const dynamic = 'force-dynamic'

export function POST(
  request: Request,
  context: { params: Promise<{ runId: string }> },
) {
  return context.params.then(({ runId }) =>
    handleCreateGeneratedArtifact(
      request,
      runId,
      generatedArtifactRouteDependencies(),
    ),
  )
}
