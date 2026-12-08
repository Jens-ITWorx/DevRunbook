import { handleDownloadGeneratedArtifact } from '../../artifact-http'
import { generatedArtifactRouteDependencies } from '../../artifact-route-dependencies'

export const dynamic = 'force-dynamic'

export function GET(
  request: Request,
  context: { params: Promise<{ artifactId: string }> },
) {
  return context.params.then(({ artifactId }) =>
    handleDownloadGeneratedArtifact(
      request,
      artifactId,
      generatedArtifactRouteDependencies(),
    ),
  )
}
