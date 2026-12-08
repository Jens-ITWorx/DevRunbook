import { playbookModel } from '../../components/composer/composer-model'
import { QuickStart } from '../../components/start/quick-start'
import { quickTaskDefinitions } from '../../components/start/quick-start-model'
import {
  getPlaybookVersion,
  searchPlaybooks,
} from '../../lib/built-in-playbooks'
import { resolveAuthenticatedPageContext } from '../../server/authenticated-page-context'
import { getRepositoryProfileServer } from '../../server/repository-profiles'
import { getRepositoryPreferenceServer } from '../../server/repository-preferences'
import { cookies, headers } from 'next/headers'
import { detectLocale } from '../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

export default async function StartPage() {
  const cookieStore = await cookies()
  const locale = detectLocale(
    cookieStore.get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const actor = await resolveAuthenticatedPageContext('/start')
  const scope = { workspaceId: actor.workspaceId, userId: actor.userId }
  const [catalog, repositoryPage, preferences] = await Promise.all([
    searchPlaybooks({}, scope),
    getRepositoryProfileServer()
      .list(actor, { archived: false, limit: 100 })
      .catch(() => ({ items: [], nextCursor: null })),
    getRepositoryPreferenceServer()
      .list(actor)
      .catch(() => []),
  ])
  const summaries = new Map(
    catalog.map((playbook) => [playbook.slug, playbook]),
  )
  const tasks = (
    await Promise.all(
      quickTaskDefinitions.map(async (definition) => {
        const summary = summaries.get(definition.slug)
        if (!summary) return null
        const version = await getPlaybookVersion(
          summary.slug,
          summary.currentVersion,
          scope,
        )
        if (!version) return null
        return {
          definition,
          playbook: playbookModel(
            summary.slug,
            version.version,
            version.digest,
            version.manifest,
          ),
        }
      }),
    )
  ).filter((task) => task !== null)
  const repositories = (
    await Promise.all(
      repositoryPage.items.map(async (repository) => {
        const current = await getRepositoryProfileServer()
          .getProfile(actor, repository.id)
          .catch(() => null)
        if (!current) return null
        return {
          id: repository.id,
          revisionId: current.revision.id,
          name: repository.displayName,
          source: repository.sourceType,
          updatedAt: repository.updatedAt,
          lastSnapshotAt: repository.lastSnapshotAt,
        }
      }),
    )
  ).filter((repository) => repository !== null)

  return (
    <QuickStart
      canWrite={actor.workspaceRole !== 'viewer'}
      locale={locale}
      repositories={repositories}
      preferences={preferences.map((preference) => ({
        repositoryId: preference.repositoryId,
        favorite: preference.favorite,
        lastUsedAt: preference.lastUsedAt?.toISOString() ?? null,
      }))}
      tasks={tasks}
    />
  )
}
