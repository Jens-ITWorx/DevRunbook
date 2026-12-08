import { GeneratedTaskView } from '../../../components/composer/generated-task-view'
import { detectLocale } from '../../../components/presentation/presentation-model'
import { resolveAuthenticatedPageContext } from '../../../server/authenticated-page-context'
import { cookies, headers } from 'next/headers'

export const dynamic = 'force-dynamic'

export default async function GeneratedTaskPage({
  params,
}: {
  readonly params: Promise<{ runId: string }>
}) {
  const { runId } = await params
  const actor = await resolveAuthenticatedPageContext(
    `/runs/${encodeURIComponent(runId)}`,
  )
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  return (
    <GeneratedTaskView
      runId={runId}
      canCreateArtifacts={actor.workspaceRole !== 'viewer'}
      locale={locale}
    />
  )
}
