import Link from 'next/link'
import { cookies, headers } from 'next/headers'

import { detectLocale } from '../../components/presentation/presentation-model'
import { resolveAuthenticatedPageContext } from '../../server/authenticated-page-context'
import { getAuthoritativeCompositionServer } from '../../server/authoritative-compositions'

function playbookName(snapshot: Readonly<Record<string, unknown>>): string {
  return typeof snapshot.slug === 'string' ? snapshot.slug : 'Generated task'
}

type RunSearchParameters = Readonly<{
  q?: string
  status?: string
}>

export default async function RunsPage({
  searchParams,
}: {
  readonly searchParams: Promise<RunSearchParameters>
}) {
  const parameters = await searchParams
  const query = parameters.q?.trim().slice(0, 120) ?? ''
  const status =
    parameters.status === 'ready' || parameters.status === 'blocked'
      ? parameters.status
      : 'all'
  const actor = await resolveAuthenticatedPageContext('/runs')
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const nl = locale === 'nl'
  const page = await getAuthoritativeCompositionServer()
    .list(actor, { limit: 50 })
    .catch(() => ({ items: [], nextCursor: null }))
  const normalizedQuery = query.toLocaleLowerCase(locale)
  const filteredItems = page.items.filter((run) => {
    const matchesQuery = playbookName(run.snapshots.playbook)
      .toLocaleLowerCase(locale)
      .includes(normalizedQuery)
    const matchesStatus =
      status === 'all' || run.lint.exportReadiness === status
    return matchesQuery && matchesStatus
  })
  return (
    <div className="drb-content">
      <header className="drb-page-header">
        <div>
          <p className="drb-eyebrow">{nl ? 'Mijn taken' : 'My tasks'}</p>
          <h1>{nl ? 'Gegenereerde taken' : 'Generated tasks'}</h1>
        </div>
        <Link href="/start">{nl ? 'Nieuwe taak' : 'New task'}</Link>
      </header>
      {page.items.length ? (
        <>
          <section className="drb-panel">
            <form className="drb-search-form" method="get">
              <label htmlFor="run-search">
                {nl ? 'Zoek in taken' : 'Search tasks'}
              </label>
              <input
                defaultValue={query}
                id="run-search"
                maxLength={120}
                name="q"
                placeholder={nl ? 'Naam van een taak' : 'Task name'}
                type="search"
              />
              <label htmlFor="run-status">{nl ? 'Status' : 'Status'}</label>
              <select defaultValue={status} id="run-status" name="status">
                <option value="all">
                  {nl ? 'Alle statussen' : 'All statuses'}
                </option>
                <option value="ready">{nl ? 'Klaar' : 'Ready'}</option>
                <option value="blocked">
                  {nl ? 'Actie nodig' : 'Action needed'}
                </option>
              </select>
              <button type="submit">{nl ? 'Filteren' : 'Filter'}</button>
            </form>
          </section>
          <p aria-live="polite">
            {nl
              ? `${filteredItems.length} van ${page.items.length} taken`
              : `${filteredItems.length} of ${page.items.length} tasks`}
          </p>
          {filteredItems.length ? (
            <div className="drb-stack">
              {filteredItems.map((run) => (
                <section className="drb-panel" key={run.id}>
                  <h2>
                    <Link href={`/runs/${encodeURIComponent(run.id)}`}>
                      {playbookName(run.snapshots.playbook)}
                    </Link>
                  </h2>
                  <p>
                    <time dateTime={run.generatedAt}>
                      {new Intl.DateTimeFormat(locale, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }).format(new Date(run.generatedAt))}
                    </time>{' '}
                    ·{' '}
                    {run.lint.exportReadiness === 'ready'
                      ? nl
                        ? 'Klaar'
                        : 'Ready'
                      : nl
                        ? 'Actie nodig'
                        : 'Action needed'}
                  </p>
                </section>
              ))}
            </div>
          ) : (
            <section className="drb-panel">
              <h2>{nl ? 'Geen overeenkomsten' : 'No matches'}</h2>
              <p>
                {nl
                  ? 'Pas je zoekterm of statusfilter aan.'
                  : 'Adjust your search term or status filter.'}
              </p>
              <Link href="/runs">
                {nl ? 'Filters wissen' : 'Clear filters'}
              </Link>
            </section>
          )}
        </>
      ) : (
        <section className="drb-panel">
          <h2>{nl ? 'Nog geen taken' : 'No tasks yet'}</h2>
          <p>
            {nl
              ? 'Start je eerste taak; ze verschijnt daarna hier.'
              : 'Start your first task and it will appear here.'}
          </p>
          <Link
            className="drb-link-button drb-link-button--primary"
            href="/start"
          >
            {nl ? 'Eerste taak maken' : 'Create your first task'}
          </Link>
        </section>
      )}
    </div>
  )
}
