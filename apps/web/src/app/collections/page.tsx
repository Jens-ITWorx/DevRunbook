import { ArrowLeft } from 'lucide-react'
import { cookies, headers } from 'next/headers'
import Link from 'next/link'

import { CollectionsManager } from '../../components/library/collections-manager'
import { searchPlaybooks } from '../../lib/built-in-playbooks'
import { resolveAuthenticatedPageContext } from '../../server/authenticated-page-context'
import { listPersonalPlaybookCollections } from '../../server/playbook-collections'
import { detectLocale } from '../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

export default async function CollectionsPage() {
  const actor = await resolveAuthenticatedPageContext('/collections')
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const nl = locale === 'nl'
  const [collections, playbooks] = await Promise.all([
    listPersonalPlaybookCollections(actor),
    searchPlaybooks(
      { sort: 'title' },
      { workspaceId: actor.workspaceId, userId: actor.userId },
    ),
  ])

  return (
    <div className="drb-page drb-collections-page">
      <header className="drb-page-header">
        <div>
          <p className="drb-eyebrow">
            {nl ? 'Persoonlijke bibliotheek' : 'Personal library'}
          </p>
          <h1>{nl ? 'Verzamelingen' : 'Collections'}</h1>
          <p>
            {nl
              ? 'Groepeer beschikbare taken in persoonlijke verzamelingen. Verzamelingen ordenen alleen inhoud en voeren nooit projectcommando’s uit.'
              : 'Group accessible playbooks into named personal sets. Collections organize content only; they never execute repository commands.'}
          </p>
        </div>
        <Link className="drb-link-button" href="/library">
          <ArrowLeft aria-hidden="true" size={16} />{' '}
          {nl ? 'Terug naar bibliotheek' : 'Back to Library'}
        </Link>
      </header>
      <CollectionsManager
        locale={locale}
        initialCollections={collections.map((collection) => ({
          ...collection,
          createdAt: collection.createdAt.toISOString(),
          updatedAt: collection.updatedAt.toISOString(),
        }))}
        playbooks={playbooks.map((playbook) => ({
          id: playbook.id,
          slug: playbook.slug,
          title: playbook.title,
          summary: playbook.summary,
          lifecycle: playbook.lifecycle,
          source: playbook.source,
          favorite: playbook.favorite,
        }))}
      />
    </div>
  )
}
