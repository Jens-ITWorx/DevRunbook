import { notFound } from 'next/navigation'
import { cookies, headers } from 'next/headers'

import { PlaybookDetail } from '../../../../../components/playbooks/playbook-detail'
import {
  getPlaybookDetail,
  getPlaybookVersion,
} from '../../../../../lib/built-in-playbooks'
import { createPlaybookDetailViewModel } from '../../../../../lib/playbooks'
import { resolveAuthenticatedPageContext } from '../../../../../server/authenticated-page-context'
import { detectLocale } from '../../../../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

export default async function PlaybookVersionPage({
  params,
}: {
  readonly params: Promise<{ slug: string; version: string }>
}) {
  const { slug, version } = await params
  const actor = await resolveAuthenticatedPageContext(
    `/library/${slug}/versions/${version}`,
  )
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const scope = { workspaceId: actor.workspaceId, userId: actor.userId }
  const [detail, selected] = await Promise.all([
    getPlaybookDetail(slug, scope),
    getPlaybookVersion(slug, version, scope),
  ])
  if (!detail || !selected) notFound()
  const view = createPlaybookDetailViewModel(selected)
  return (
    <PlaybookDetail
      detail={detail}
      view={view}
      template={selected.template}
      locale={locale}
    />
  )
}
