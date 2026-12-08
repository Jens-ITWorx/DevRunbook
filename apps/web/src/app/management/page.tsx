import Link from 'next/link'
import { cookies, headers } from 'next/headers'

import { detectLocale } from '../../components/presentation/presentation-model'
import { resolveAuthenticatedPageContext } from '../../server/authenticated-page-context'

export default async function ManagementPage() {
  const actor = await resolveAuthenticatedPageContext('/management')
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const nl = locale === 'nl'
  if (actor.workspaceRole !== 'owner') {
    return (
      <div className="drb-content">
        <section className="drb-state drb-state--empty" role="status">
          <p className="drb-eyebrow">
            {nl ? 'Alleen voor eigenaars' : 'Owners only'}
          </p>
          <h1>
            {nl
              ? 'Je hebt geen toegang tot werkruimtebeheer.'
              : 'You do not have access to workspace management.'}
          </h1>
          <p>
            {nl
              ? 'Je huidige rol blijft actief. Een eigenaar beheert koppelingen, achtergrondtaken en auditinformatie.'
              : 'Your current role remains active. An owner manages integrations, background jobs and audit information.'}
          </p>
          <Link className="drb-link-button" href="/start">
            {nl ? 'Terug naar Nieuwe taak' : 'Return to New task'}
          </Link>
        </section>
      </div>
    )
  }
  return (
    <div className="drb-content">
      <header className="drb-page-header">
        <div>
          <p className="drb-eyebrow">{nl ? 'Beheer' : 'Management'}</p>
          <h1>{nl ? 'Werkruimte beheren' : 'Manage workspace'}</h1>
          <p>
            {nl
              ? 'Beheer koppelingen en controleer verwerking voor deze werkruimte.'
              : 'Manage integrations and review processing for this workspace.'}
          </p>
        </div>
      </header>
      <div className="drb-stack">
        <section className="drb-panel">
          <h2>
            <Link href="/operations">
              {nl ? 'Activiteit en taken' : 'Activity and jobs'}
            </Link>
          </h2>
          <p>
            {nl
              ? 'Controleer verwerking, fouten en auditgeschiedenis.'
              : 'Review processing, failures and audit history.'}
          </p>
        </section>
        <section className="drb-panel">
          <h2>
            <Link href="/settings/integrations">
              {nl ? 'Koppelingen' : 'Integrations'}
            </Link>
          </h2>
          <p>
            {nl
              ? 'Beheer veilige verbindingen met je ontwikkelplatform.'
              : 'Manage safe connections to your development platform.'}
          </p>
        </section>
      </div>
    </div>
  )
}
