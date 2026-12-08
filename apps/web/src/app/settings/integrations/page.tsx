import type { ActorContext } from '@devrunbook/application'
import { cookies, headers } from 'next/headers'

import {
  detectLocale,
  type SupportedLocale,
} from '../../../components/presentation/presentation-model'
import { IntegrationList } from '../../../components/integrations/integration-list'
import { resolveAuthenticatedPageContext } from '../../../server/authenticated-page-context'
import {
  getIntegrationPageDependencies,
  type IntegrationPageDependencies,
} from '../integration-page-dependencies'

export const dynamic = 'force-dynamic'

export async function renderIntegrationListPage(
  actor: ActorContext,
  dependencies: IntegrationPageDependencies,
  locale: SupportedLocale = 'en',
) {
  try {
    return (
      <IntegrationList
        integrations={await dependencies.list(actor)}
        canWrite={actor.workspaceRole !== 'viewer'}
        locale={locale}
      />
    )
  } catch {
    return (
      <IntegrationList
        integrations={[]}
        canWrite={actor.workspaceRole !== 'viewer'}
        degradedMessage="Connection health could not be read. Retry after the integration service recovers."
        locale={locale}
      />
    )
  }
}

export default async function IntegrationsPage() {
  const actor = await resolveAuthenticatedPageContext('/settings/integrations')
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  return renderIntegrationListPage(
    actor,
    getIntegrationPageDependencies(),
    locale,
  )
}
