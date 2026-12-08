import type { PlaybookCatalogQuery } from '@devrunbook/db'
import { ArrowRight, Filter, Search } from 'lucide-react'
import { cookies, headers } from 'next/headers'
import Link from 'next/link'
import { redirect } from 'next/navigation'

import {
  LibraryResults,
  type LibraryResultItem,
} from '../../components/library/library-results'
import {
  activeLibraryFilterCount,
  clearAllLibraryCriteria,
  parseLibraryUrlState,
  serializeLibraryUrlState,
  type LibraryFilterName,
  type LibraryUrlState,
} from '../../lib/library'
import { searchPlaybooks } from '../../lib/built-in-playbooks'
import {
  AuthenticatedWorkspaceContextError,
  resolveAuthenticatedWorkspaceContext,
} from '../../server/authenticated-workspace-context'
import { detectLocale } from '../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

type SearchParameters = Record<string, string | string[] | undefined>

function toParameters(values: SearchParameters): URLSearchParams {
  const parameters = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) parameters.append(name, item)
    }
  }
  return parameters
}

function facetValues(
  items: readonly { [key: string]: unknown }[],
  field: string,
): string[] {
  return [
    ...new Set(
      items.flatMap((item) => {
        const value = item[field]
        return Array.isArray(value)
          ? value.filter((entry): entry is string => typeof entry === 'string')
          : typeof value === 'string'
            ? [value]
            : []
      }),
    ),
  ].sort((left, right) => left.localeCompare(right, 'en'))
}

function hiddenState(state: LibraryUrlState, omit: string[] = []) {
  const parameters = new URLSearchParams(
    serializeLibraryUrlState(state).slice(1),
  )
  omit.forEach((name) => parameters.delete(name))
  return [...parameters.entries()].map(([name, value], index) => (
    <input
      key={`${name}-${value}-${index}`}
      type="hidden"
      name={name}
      value={value}
    />
  ))
}

function FilterGroup({
  label,
  name,
  values,
  selected,
}: {
  readonly label: string
  readonly name: LibraryFilterName
  readonly values: readonly string[]
  readonly selected: readonly string[]
}) {
  if (values.length === 0) return null
  return (
    <fieldset className="drb-filter-group">
      <legend>{label}</legend>
      {values.map((value) => (
        <label key={value}>
          <input
            type="checkbox"
            name={name}
            value={value}
            defaultChecked={selected.includes(value)}
          />
          <span>{value.replaceAll('_', ' ')}</span>
        </label>
      ))}
    </fieldset>
  )
}

export default async function LibraryPage({
  searchParams,
}: {
  readonly searchParams: Promise<SearchParameters>
}) {
  const parameters = toParameters(await searchParams)
  const parsed = parseLibraryUrlState(parameters)
  const requestHeaders = await headers()
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    requestHeaders.get('accept-language'),
  )
  const copy = locale === 'nl' ? nl : en
  let actor
  try {
    actor = await resolveAuthenticatedWorkspaceContext(
      new Request('http://devrunbook.local/library', {
        headers: requestHeaders,
      }),
    )
  } catch (error) {
    if (
      error instanceof AuthenticatedWorkspaceContextError &&
      error.code === 'authentication_required'
    ) {
      redirect('/login?returnTo=%2Flibrary')
    }
    throw error
  }
  const scope = { workspaceId: actor.workspaceId, userId: actor.userId }
  const query: PlaybookCatalogQuery = {
    ...(parsed.state.q ? { q: parsed.state.q } : {}),
    ...parsed.state.filters,
    ...(parsed.state.favorites ? { favorite: true } : {}),
    sort: parsed.state.sort,
  }
  const [items, accessible] = await Promise.all([
    searchPlaybooks(query, scope),
    searchPlaybooks({}, scope),
  ])
  const resultItems: LibraryResultItem[] = items.map((item) => ({
    ...item,
    publishedAt: item.publishedAt.toISOString(),
  }))
  const activeCount = activeLibraryFilterCount(parsed.state)
  const cardHref = `/library${serializeLibraryUrlState({ ...parsed.state, view: 'card' })}`
  const denseHref = `/library${serializeLibraryUrlState({ ...parsed.state, view: 'dense' })}`
  const clearHref = `/library${serializeLibraryUrlState(
    clearAllLibraryCriteria(parsed.state),
  )}`
  const facetSource = accessible as unknown as readonly {
    [key: string]: unknown
  }[]

  return (
    <div className="drb-page drb-library-page">
      <header className="drb-page-header">
        <div>
          <p className="drb-eyebrow">{copy.eyebrow}</p>
          <h1>{copy.title}</h1>
          <p>{copy.intro}</p>
        </div>
        <div className="drb-page-header__actions">
          <Link className="drb-link-button" href="/collections">
            {copy.collections}
          </Link>
          <Link
            className="drb-link-button drb-link-button--primary"
            href="/composer/new"
          >
            {copy.start} <ArrowRight aria-hidden="true" size={16} />
          </Link>
        </div>
      </header>

      {parsed.warnings.length > 0 ? (
        <section className="drb-state drb-state--warning" role="status">
          <h2>{copy.ignoredTitle}</h2>
          <p>{copy.ignoredBody}</p>
          <ul>
            {parsed.warnings.map((warning, index) => (
              <li key={`${warning.parameter}-${index}`}>{warning.message}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="drb-library-toolbar" aria-label={copy.controls}>
        <form action="/library" method="get" className="drb-search-form">
          <label htmlFor="library-search">{copy.searchLabel}</label>
          <div>
            <Search aria-hidden="true" size={18} />
            <input
              id="library-search"
              name="q"
              type="search"
              defaultValue={parsed.state.q}
              maxLength={200}
              placeholder={copy.searchPlaceholder}
            />
            {hiddenState(parsed.state, ['q', 'cursor'])}
            <button type="submit">{copy.search}</button>
          </div>
        </form>

        <form action="/library" method="get" className="drb-sort-form">
          <label htmlFor="library-sort">{copy.sortLabel}</label>
          <select
            id="library-sort"
            name="sort"
            defaultValue={parsed.state.sort}
          >
            <option value="relevance">{copy.relevance}</option>
            <option value="updated">{copy.recent}</option>
            <option value="title">{copy.titleSort}</option>
            <option value="quality">{copy.qualitySort}</option>
          </select>
          {hiddenState(parsed.state, ['sort', 'cursor'])}
          <button type="submit">{copy.apply}</button>
        </form>

        <div className="drb-view-switch" aria-label={copy.resultView}>
          <Link
            aria-current={parsed.state.view === 'card' ? 'page' : undefined}
            href={cardHref}
          >
            {copy.cards}
          </Link>
          <Link
            aria-current={parsed.state.view === 'dense' ? 'page' : undefined}
            href={denseHref}
          >
            {copy.compact}
          </Link>
        </div>
      </section>

      <div className="drb-library-layout">
        <aside className="drb-library-filters" aria-label={copy.filtersLabel}>
          <details>
            <summary>
              <Filter aria-hidden="true" size={17} /> {copy.filters}
              {activeCount > 0 ? <span>{activeCount}</span> : null}
            </summary>
            <form action="/library" method="get">
              {hiddenState(parsed.state, [
                'category',
                'type',
                'mode',
                'autonomy',
                'riskTier',
                'stack',
                'lifecycle',
                'quality',
                'source',
                'favorites',
                'cursor',
              ])}
              <label className="drb-favorite-filter">
                <input
                  type="checkbox"
                  name="favorites"
                  value="true"
                  defaultChecked={parsed.state.favorites}
                />
                {copy.savedOnly}
              </label>
              <FilterGroup
                label={copy.category}
                name="category"
                values={facetValues(facetSource, 'category')}
                selected={parsed.state.filters.category}
              />
              <FilterGroup
                label={copy.type}
                name="type"
                values={facetValues(facetSource, 'type')}
                selected={parsed.state.filters.type}
              />
              <FilterGroup
                label={copy.workMode}
                name="mode"
                values={facetValues(facetSource, 'supportedModes')}
                selected={parsed.state.filters.mode}
              />
              <FilterGroup
                label={copy.autonomy}
                name="autonomy"
                values={[
                  'observe',
                  'diagnose',
                  'plan',
                  'implement',
                  'verify',
                  'repair',
                ]}
                selected={parsed.state.filters.autonomy}
              />
              <FilterGroup
                label={copy.risk}
                name="riskTier"
                values={facetValues(facetSource, 'riskTier')}
                selected={parsed.state.filters.riskTier}
              />
              <FilterGroup
                label={copy.stack}
                name="stack"
                values={facetValues(facetSource, 'stacks')}
                selected={parsed.state.filters.stack}
              />
              <FilterGroup
                label={copy.lifecycle}
                name="lifecycle"
                values={facetValues(facetSource, 'lifecycle')}
                selected={parsed.state.filters.lifecycle}
              />
              <FilterGroup
                label={copy.quality}
                name="quality"
                values={facetValues(facetSource, 'qualityStatus')}
                selected={parsed.state.filters.quality}
              />
              <FilterGroup
                label={copy.source}
                name="source"
                values={facetValues(facetSource, 'source')}
                selected={parsed.state.filters.source}
              />
              <div className="drb-filter-actions">
                <button type="submit">{copy.applyFilters}</button>
                <Link href={clearHref}>{copy.clearAll}</Link>
              </div>
            </form>
          </details>
        </aside>

        <section
          className="drb-library-results"
          aria-labelledby="results-heading"
        >
          <div className="drb-results-heading">
            <div>
              <p className="drb-eyebrow">{copy.available}</p>
              <h2 id="results-heading">
                {items.length} {items.length === 1 ? copy.item : copy.items}
              </h2>
            </div>
            {activeCount > 0 || parsed.state.q ? (
              <Link href={clearHref}>{copy.reset}</Link>
            ) : null}
          </div>
          {items.length > 0 ? (
            <LibraryResults
              initialItems={resultItems}
              view={parsed.state.view}
              locale={locale}
            />
          ) : (
            <div className="drb-state drb-state--empty">
              <p className="drb-eyebrow">{copy.noMatches}</p>
              <h3>{copy.emptyTitle}</h3>
              <p>{copy.emptyBody}</p>
              <Link
                className="drb-link-button drb-link-button--primary"
                href={clearHref}
              >
                {copy.showAll}
              </Link>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

const en = {
  eyebrow: 'Task library',
  title: 'Choose a proven task',
  intro:
    'Find a reusable task by outcome, technology or risk. Viewing a task never runs repository code.',
  collections: 'Saved collections',
  start: 'Create a custom task',
  ignoredTitle: 'Some filters were ignored',
  ignoredBody: 'Unsupported values were removed so you can keep browsing.',
  controls: 'Library controls',
  searchLabel: 'Search tasks',
  searchPlaceholder: 'Describe a task, bug, audit or improvement',
  search: 'Search',
  sortLabel: 'Sort results',
  relevance: 'Relevance',
  recent: 'Recently updated',
  titleSort: 'Title',
  qualitySort: 'Quality status',
  apply: 'Apply',
  resultView: 'Result view',
  cards: 'Cards',
  compact: 'Compact',
  filtersLabel: 'Task filters',
  filters: 'Filters',
  savedOnly: 'Saved tasks only',
  category: 'Category',
  type: 'Type',
  workMode: 'Work mode',
  autonomy: 'Autonomy support',
  risk: 'Risk',
  stack: 'Technology',
  lifecycle: 'Maturity',
  quality: 'Quality',
  source: 'Source',
  applyFilters: 'Apply filters',
  clearAll: 'Clear all',
  available: 'Available tasks',
  item: 'task',
  items: 'tasks',
  reset: 'Reset search and filters',
  noMatches: 'No matches',
  emptyTitle: 'No task matches your choices.',
  emptyBody: 'Remove a filter or describe the intended outcome more broadly.',
  showAll: 'Show all tasks',
} as const

const nl: Record<keyof typeof en, string> = {
  eyebrow: 'Taakbibliotheek',
  title: 'Kies een bewezen taak',
  intro:
    'Vind een herbruikbare taak op resultaat, technologie of risico. Een taak bekijken voert nooit repositorycode uit.',
  collections: 'Bewaarde collecties',
  start: 'Aangepaste taak maken',
  ignoredTitle: 'Sommige filters zijn genegeerd',
  ignoredBody:
    'Niet-ondersteunde waarden zijn verwijderd zodat je verder kunt bladeren.',
  controls: 'Bediening taakbibliotheek',
  searchLabel: 'Taken zoeken',
  searchPlaceholder: 'Beschrijf een taak, fout, audit of verbetering',
  search: 'Zoeken',
  sortLabel: 'Resultaten sorteren',
  relevance: 'Relevantie',
  recent: 'Recent bijgewerkt',
  titleSort: 'Titel',
  qualitySort: 'Kwaliteitsstatus',
  apply: 'Toepassen',
  resultView: 'Resultaatweergave',
  cards: 'Kaarten',
  compact: 'Compact',
  filtersLabel: 'Taakfilters',
  filters: 'Filters',
  savedOnly: 'Alleen bewaarde taken',
  category: 'Categorie',
  type: 'Type',
  workMode: 'Werkmodus',
  autonomy: 'Ondersteunde werkwijze',
  risk: 'Risico',
  stack: 'Technologie',
  lifecycle: 'Volwassenheid',
  quality: 'Kwaliteit',
  source: 'Bron',
  applyFilters: 'Filters toepassen',
  clearAll: 'Alles wissen',
  available: 'Beschikbare taken',
  item: 'taak',
  items: 'taken',
  reset: 'Zoekopdracht en filters wissen',
  noMatches: 'Geen resultaten',
  emptyTitle: 'Geen taak past bij je keuzes.',
  emptyBody: 'Verwijder een filter of beschrijf het gewenste resultaat ruimer.',
  showAll: 'Alle taken tonen',
}
