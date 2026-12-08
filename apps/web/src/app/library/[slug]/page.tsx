import { notFound } from 'next/navigation'
import { cookies, headers } from 'next/headers'

import { PlaybookDetail } from '../../../components/playbooks/playbook-detail'
import {
  getPlaybookDetail,
  getPlaybookVersion,
} from '../../../lib/built-in-playbooks'
import { createPlaybookDetailViewModel } from '../../../lib/playbooks'
import { resolveAuthenticatedPageContext } from '../../../server/authenticated-page-context'
import { detectLocale } from '../../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

export default async function PlaybookDetailPage({
  params,
}: {
  readonly params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const actor = await resolveAuthenticatedPageContext(`/library/${slug}`)
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const scope = { workspaceId: actor.workspaceId, userId: actor.userId }
  const detail = await getPlaybookDetail(slug, scope)
  if (!detail) notFound()
  const selected =
    detail.current ??
    (detail.versions[0]
      ? await getPlaybookVersion(slug, detail.versions[0].version, scope)
      : null)
  if (!selected) notFound()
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
