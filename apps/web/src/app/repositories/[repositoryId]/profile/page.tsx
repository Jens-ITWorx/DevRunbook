import Link from 'next/link'
import { cookies, headers } from 'next/headers'
import { notFound } from 'next/navigation'

import { detectLocale } from '../../../../components/presentation/presentation-model'
import { RepositoryProfileEditor } from '../../../../components/repositories/repository-profile-editor'
import { resolveAuthenticatedPageContext } from '../../../../server/authenticated-page-context'
import { getRepositoryProfileServer } from '../../../../server/repository-profiles'

export const dynamic = 'force-dynamic'

export default async function EditRepositoryProfilePage({
  params,
}: {
  readonly params: Promise<{ readonly repositoryId: string }>
}) {
  const { repositoryId } = await params
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      repositoryId,
    )
  ) {
    notFound()
  }
  const pathname = `/repositories/${repositoryId}/profile`
  const actor = await resolveAuthenticatedPageContext(pathname)
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const nl = locale === 'nl'
  const canWrite =
    actor.workspaceRole === 'owner' || actor.workspaceRole === 'editor'
  if (!canWrite) {
    return (
      <div className="drb-page">
        <header className="drb-page-header">
          <div>
            <p className="drb-eyebrow">
              {nl ? 'Werkruimte alleen-lezen' : 'Read-only workspace role'}
            </p>
            <h1>
              {nl
                ? 'Profiel bewerken niet beschikbaar'
                : 'Profile editing unavailable'}
            </h1>
            <p>
              {nl
                ? 'Een bewerker of eigenaar moet onveranderlijke profielrevisies maken. Je huidige toegang blijft alleen-lezen.'
                : 'An editor or owner must create immutable profile revisions. Your current workspace access remains read-only.'}
            </p>
          </div>
        </header>
        <section className="drb-state drb-state--empty" role="status">
          <h2>
            {nl
              ? 'Er kunnen geen wijzigingen worden opgeslagen.'
              : 'No changes can be saved.'}
          </h2>
          <Link
            className="drb-link-button"
            href={`/repositories/${repositoryId}`}
          >
            {nl ? 'Terug naar project' : 'Return to repository'}
          </Link>
        </section>
      </div>
    )
  }

  let current
  try {
    current = await getRepositoryProfileServer().getProfile(actor, repositoryId)
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String(error.code)
        : ''
    if (code === 'repository_not_found' || code === 'workspace_access_denied') {
      notFound()
    }
    return (
      <div className="drb-page">
        <header className="drb-page-header">
          <div>
            <p className="drb-eyebrow">
              {nl
                ? 'Projectdienst niet beschikbaar'
                : 'Repository service unavailable'}
            </p>
            <h1>
              {nl
                ? 'Profiel kan niet veilig worden geladen'
                : 'Profile cannot be loaded safely'}
            </h1>
            <p>
              {nl
                ? 'De editor is niet geopend omdat de huidige revisie en ETag niet konden worden gecontroleerd.'
                : 'No local editor was opened because the current revision and ETag could not be verified.'}
            </p>
          </div>
        </header>
        <section className="drb-state drb-state--empty" role="alert">
          <h2>
            {nl
              ? 'Probeer opnieuw zodra de dienst beschikbaar is.'
              : 'Try again when the service is available.'}
          </h2>
          <Link
            className="drb-link-button"
            href={`/repositories/${repositoryId}`}
          >
            {nl ? 'Terug naar project' : 'Return to repository'}
          </Link>
        </section>
      </div>
    )
  }

  return (
    <div className="drb-page">
      <header className="drb-page-header">
        <div>
          <p className="drb-eyebrow">
            {nl
              ? 'Onveranderlijke profielgeschiedenis'
              : 'Immutable profile history'}
          </p>
          <h1>{nl ? 'Projectprofiel bewerken' : 'Edit repository profile'}</h1>
          <p>
            {nl
              ? 'Opslaan maakt alleen een nieuwe revisie wanneer gecontroleerde inhoud wijzigt. Gelijktijdige wijzigingen vereisen vernieuwen en beoordelen.'
              : 'Saving creates a new revision only when governed content changes. Concurrent edits require reload and review.'}
          </p>
        </div>
        <Link
          className="drb-link-button"
          href={`/repositories/${repositoryId}`}
        >
          {nl ? 'Terug naar project' : 'Back to repository'}
        </Link>
      </header>
      <RepositoryProfileEditor
        mode="edit"
        repositoryId={repositoryId}
        initialProfile={current.revision.profile}
        initialEtag={current.etag}
        locale={locale}
      />
    </div>
  )
}
