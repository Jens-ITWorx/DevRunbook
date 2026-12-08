import { notFound } from 'next/navigation'
import { cookies, headers } from 'next/headers'

import {
  RepositoryDetail,
  RepositoryDetailDegraded,
} from '../../../components/repositories/repository-read-view'
import { resolveAuthenticatedPageContext } from '../../../server/authenticated-page-context'
import { getRepositoryProfileServer } from '../../../server/repository-profiles'
import { detectLocale } from '../../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

function isConcealedRepositoryError(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false
  return (
    error.code === 'repository_not_found' ||
    error.code === 'workspace_access_denied'
  )
}

export default async function RepositoryDetailPage({
  params,
}: {
  readonly params: Promise<{ readonly repositoryId: string }>
}) {
  const { repositoryId } = await params
  const pathname = `/repositories/${encodeURIComponent(repositoryId)}`
  const actor = await resolveAuthenticatedPageContext(pathname)
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const server = getRepositoryProfileServer()
  try {
    const [repository, current] = await Promise.all([
      server.get(actor, repositoryId),
      server.getProfile(actor, repositoryId),
    ])
    return (
      <RepositoryDetail
        repository={repository}
        current={current}
        canWrite={actor.workspaceRole !== 'viewer'}
        locale={locale}
      />
    )
  } catch (error) {
    if (isConcealedRepositoryError(error)) notFound()
    return <RepositoryDetailDegraded locale={locale} />
  }
}
