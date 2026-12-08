import type { ActorContext } from '@devrunbook/application'
import { cookies, headers } from 'next/headers'

import {
  detectLocale,
  type SupportedLocale,
} from '../../../../../components/presentation/presentation-model'
import { GiteaConnectionDetail } from '../../../../../components/integrations/gitea-connection-detail'
import { IntegrationUnavailable } from '../../../../../components/integrations/integration-unavailable'
import { RepositoryDiscovery } from '../../../../../components/integrations/repository-discovery'
import { resolveAuthenticatedPageContext } from '../../../../../server/authenticated-page-context'
import {
  getIntegrationPageDependencies,
  type IntegrationPageDependencies,
} from '../../../integration-page-dependencies'

export const dynamic = 'force-dynamic'

function oneCursor(value: string | string[] | undefined): string | null {
  const candidate = Array.isArray(value) ? value.at(-1) : value
  if (!candidate || candidate.length > 500) return null
  return candidate
}

export async function renderGiteaDetailPage(
  actor: ActorContext,
  integrationId: string,
  cursor: string | null,
  dependencies: IntegrationPageDependencies,
  locale: SupportedLocale = 'en',
) {
  try {
    const model = await dependencies.detail(actor, integrationId, cursor)
    return (
      <>
        <GiteaConnectionDetail
          integration={model.integration}
          canWrite={actor.workspaceRole !== 'viewer'}
          testAction={`/api/v1/integrations/gitea/${encodeURIComponent(integrationId)}/test`}
          locale={locale}
        />
        <RepositoryDiscovery
          discovery={model.discovery}
          canWrite={actor.workspaceRole !== 'viewer'}
          importAction={`/api/v1/integrations/gitea/${encodeURIComponent(integrationId)}/repositories/import`}
          nextPageHref={model.nextPageHref}
          locale={locale}
        />
      </>
    )
  } catch {
    return (
      <IntegrationUnavailable
        title={locale === 'nl' ? 'Gitea-koppeling' : 'Gitea connection'}
        message={
          locale === 'nl'
            ? 'Koppelingsstatus, mogelijkheden en projectdetectie konden niet worden geladen.'
            : 'Connection health, capabilities and discovery could not be loaded.'
        }
      />
    )
  }
}

export default async function GiteaConnectionPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly integrationId: string }>
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { integrationId } = await params
  const actor = await resolveAuthenticatedPageContext(
    `/settings/integrations/gitea/${encodeURIComponent(integrationId)}`,
  )
  const cursor = oneCursor((await searchParams).cursor)
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  return renderGiteaDetailPage(
    actor,
    integrationId,
    cursor,
    getIntegrationPageDependencies(),
    locale,
  )
}
