import type { RepositoryListQuery } from '@devrunbook/application'
import { cookies, headers } from 'next/headers'

import {
  parseRepositoryListState,
  RepositoryOverview,
  type RepositorySearchParameters,
} from '../../components/repositories/repository-read-view'
import { resolveAuthenticatedPageContext } from '../../server/authenticated-page-context'
import { getRepositoryProfileServer } from '../../server/repository-profiles'
import { detectLocale } from '../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

export default async function RepositoriesPage({
  searchParams,
}: {
  readonly searchParams: Promise<RepositorySearchParameters>
}) {
  const parsed = parseRepositoryListState(await searchParams)
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const actor = await resolveAuthenticatedPageContext('/repositories')
  const query: RepositoryListQuery = {
    limit: 24,
    ...(parsed.state.q ? { q: parsed.state.q } : {}),
    ...(parsed.state.cursor ? { cursor: parsed.state.cursor } : {}),
    ...(parsed.state.source === 'all' ? {} : { source: parsed.state.source }),
    ...(parsed.state.archived === 'all'
      ? {}
      : { archived: parsed.state.archived === 'archived' }),
  }
  try {
    const page = await getRepositoryProfileServer().list(actor, query)
    return (
      <RepositoryOverview
        locale={locale}
        model={{
          status: 'ready',
          page,
          filters: parsed.state,
          warnings: parsed.warnings,
          canWrite: actor.workspaceRole !== 'viewer',
        }}
      />
    )
  } catch {
    return (
      <RepositoryOverview
        locale={locale}
        model={{
          status: 'degraded',
          filters: parsed.state,
          warnings: parsed.warnings,
          canWrite: actor.workspaceRole !== 'viewer',
        }}
      />
    )
  }
}
