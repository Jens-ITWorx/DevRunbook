import { PromptLabOverview } from '../../components/prompt-lab/prompt-lab-overview'
import { resolveAuthenticatedPageContext } from '../../server/authenticated-page-context'
import { getPrivatePlaybookServer } from '../../server/private-playbooks'
import { cookies, headers } from 'next/headers'
import { detectLocale } from '../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

export default async function PromptLabPage() {
  const actor = await resolveAuthenticatedPageContext('/prompt-lab')
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  try {
    const drafts = await getPrivatePlaybookServer().list(actor)
    return (
      <PromptLabOverview
        locale={locale}
        model={{
          status: 'ready',
          drafts,
          canWrite: actor.workspaceRole !== 'viewer',
        }}
      />
    )
  } catch {
    return (
      <PromptLabOverview
        locale={locale}
        model={{
          status: 'degraded',
          canWrite: actor.workspaceRole !== 'viewer',
        }}
      />
    )
  }
}
