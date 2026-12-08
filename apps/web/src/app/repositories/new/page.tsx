import Link from 'next/link'
import { cookies, headers } from 'next/headers'

import { detectLocale } from '../../../components/presentation/presentation-model'
import { RepositoryProfileEditor } from '../../../components/repositories/repository-profile-editor'
import { resolveAuthenticatedPageContext } from '../../../server/authenticated-page-context'

export const dynamic = 'force-dynamic'

export default async function NewRepositoryPage() {
  const actor = await resolveAuthenticatedPageContext('/repositories/new')
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const nl = locale === 'nl'
  const canWrite =
    actor.workspaceRole === 'owner' || actor.workspaceRole === 'editor'
  return (
    <div className="drb-page">
      <header className="drb-page-header">
        <div>
          <p className="drb-eyebrow">{nl ? 'Nieuw project' : 'New project'}</p>
          <h1>{nl ? 'Projectgegevens toevoegen' : 'Add project details'}</h1>
          <p>
            {nl
              ? 'Leg gecontroleerde commando’s, paden en grenzen vast als context voor toekomstige taken. DevRunbook voert deze gegevens nooit uit.'
              : 'Save reviewed commands, paths and boundaries as context for future tasks. DevRunbook never executes this information.'}
          </p>
        </div>
        <Link className="drb-link-button" href="/repositories">
          {nl ? 'Annuleren' : 'Cancel'}
        </Link>
      </header>
      {canWrite ? (
        <RepositoryProfileEditor mode="create" locale={locale} />
      ) : (
        <section className="drb-state drb-state--empty" role="status">
          <p className="drb-eyebrow">
            {nl ? 'Alleen-lezen' : 'Read-only access'}
          </p>
          <h2>
            {nl
              ? 'Je kunt projecten bekijken, maar niet toevoegen.'
              : 'You can view projects, but cannot add one.'}
          </h2>
          <p>
            {nl
              ? 'Een bewerker of eigenaar kan dit project toevoegen. Je huidige toegang blijft ongewijzigd.'
              : 'An editor or owner can add this project. Your current access remains unchanged.'}
          </p>
          <Link className="drb-link-button" href="/repositories">
            {nl ? 'Terug naar projecten' : 'Return to projects'}
          </Link>
        </section>
      )}
    </div>
  )
}
