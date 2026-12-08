import { handleExportRepositoryProfile } from '../../../repository-http'
import { repositoryRouteDependencies } from '../../../repository-route-dependencies'

export const dynamic = 'force-dynamic'

export function GET(
  request: Request,
  context: { params: Promise<{ repositoryId: string }> },
) {
  return context.params.then(({ repositoryId }) =>
    handleExportRepositoryProfile(
      request,
      repositoryId,
      repositoryRouteDependencies(),
    ),
  )
}
