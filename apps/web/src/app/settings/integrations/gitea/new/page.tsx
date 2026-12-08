import { GiteaConnectionForm } from '../../../../../components/integrations/gitea-connection-form'
import { resolveAuthenticatedPageContext } from '../../../../../server/authenticated-page-context'
import { getIntegrationPageDependencies } from '../../../integration-page-dependencies'

export const dynamic = 'force-dynamic'

export default async function NewGiteaConnectionPage() {
  const actor = await resolveAuthenticatedPageContext(
    '/settings/integrations/gitea/new',
  )
  const dependencies = getIntegrationPageDependencies()
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  return (
    <GiteaConnectionForm
      canWrite={actor.workspaceRole !== 'viewer'}
      submissionAction={dependencies.actions.create}
      locale={locale}
    />
  )
}
import { cookies, headers } from 'next/headers'

import { detectLocale } from '../../../../../components/presentation/presentation-model'
