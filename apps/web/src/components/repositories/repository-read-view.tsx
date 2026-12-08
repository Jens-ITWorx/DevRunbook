import type {
  RepositoryPage,
  RepositoryProfileRevisionResult,
  RepositorySummary,
} from '@devrunbook/application'
import {
  ArrowRight,
  Database,
  Download,
  FileCode2,
  GitBranch,
  History,
  LockKeyhole,
  Pencil,
  Plus,
  ShieldCheck,
  TerminalSquare,
} from 'lucide-react'
import Link from 'next/link'

import { RepositoryRefreshButton } from './repository-refresh-button'
import styles from './repository-read-view.module.css'

export interface RepositoryListFilterState {
  readonly q: string
  readonly source: 'all' | 'manual' | 'gitea'
  readonly archived: 'all' | 'active' | 'archived'
  readonly cursor: string | null
}

export interface ParsedRepositoryListState {
  readonly state: RepositoryListFilterState
  readonly warnings: readonly string[]
}

export type RepositorySearchParameters = Record<
  string,
  string | string[] | undefined
>

function lastValue(
  parameters: RepositorySearchParameters,
  name: string,
): string | null {
  const value = parameters[name]
  if (Array.isArray(value)) return value.at(-1)?.trim() ?? null
  return value?.trim() ?? null
}

export function parseRepositoryListState(
  parameters: RepositorySearchParameters,
): ParsedRepositoryListState {
  const warnings: string[] = []
  const qValue = lastValue(parameters, 'q') ?? ''
  const q = qValue.length <= 200 ? qValue : ''
  if (qValue.length > 200)
    warnings.push('The invalid search query was ignored.')
  const sourceValue = lastValue(parameters, 'source')
  const source =
    sourceValue === 'manual' || sourceValue === 'gitea' ? sourceValue : 'all'
  if (
    sourceValue &&
    sourceValue !== 'all' &&
    sourceValue !== 'manual' &&
    sourceValue !== 'gitea'
  ) {
    warnings.push('The unsupported source filter was ignored.')
  }
  const archivedValue = lastValue(parameters, 'archived')
  const archived =
    archivedValue === 'true'
      ? 'archived'
      : archivedValue === 'false'
        ? 'active'
        : 'all'
  if (
    archivedValue &&
    archivedValue !== 'all' &&
    archivedValue !== 'true' &&
    archivedValue !== 'false'
  ) {
    warnings.push('The unsupported lifecycle filter was ignored.')
  }
  const cursorValue = lastValue(parameters, 'cursor')
  const cursor = cursorValue && cursorValue.length <= 500 ? cursorValue : null
  if (cursorValue && cursorValue.length > 500) {
    warnings.push('The invalid page cursor was ignored.')
  }
  return { state: { q, source, archived, cursor }, warnings }
}

export function repositoryListHref(
  state: RepositoryListFilterState,
  cursor: string | null = state.cursor,
): string {
  const parameters = new URLSearchParams()
  if (state.q) parameters.set('q', state.q)
  if (state.source !== 'all') parameters.set('source', state.source)
  if (state.archived !== 'all') {
    parameters.set('archived', state.archived === 'archived' ? 'true' : 'false')
  }
  if (cursor) parameters.set('cursor', cursor)
  const query = parameters.toString()
  return query ? `/repositories?${query}` : '/repositories'
}

export function repositoryDetailHref(repositoryId: string): string {
  return `/repositories/${encodeURIComponent(repositoryId)}`
}

export type RepositoryOverviewModel =
  | {
      readonly status: 'ready'
      readonly page: RepositoryPage
      readonly filters: RepositoryListFilterState
      readonly warnings: readonly string[]
      readonly canWrite: boolean
    }
  | {
      readonly status: 'degraded'
      readonly filters: RepositoryListFilterState
      readonly warnings: readonly string[]
      readonly canWrite: boolean
    }

function displayTimestamp(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

export function repositoryFreshness(
  repository: Pick<RepositorySummary, 'sourceType' | 'lastSnapshotAt'>,
  now = Date.now(),
  locale: 'en' | 'nl' = 'en',
): { readonly label: string; readonly tone: string } {
  const nl = locale === 'nl'
  if (repository.sourceType !== 'gitea')
    return {
      label: nl ? 'Handmatige gegevens' : 'Manual context',
      tone: 'neutral',
    }
  if (!repository.lastSnapshotAt)
    return {
      label: nl ? 'Nog niet bijgewerkt' : 'Waiting for first refresh',
      tone: 'warning',
    }
  const ageDays = Math.max(
    0,
    Math.floor((now - Date.parse(repository.lastSnapshotAt)) / 86_400_000),
  )
  if (ageDays === 0)
    return {
      label: nl ? 'Vandaag bijgewerkt' : 'Fresh today',
      tone: 'positive',
    }
  if (ageDays <= 7)
    return {
      label: nl
        ? `${ageDays} ${ageDays === 1 ? 'dag' : 'dagen'} geleden bijgewerkt`
        : `Updated ${ageDays} ${ageDays === 1 ? 'day' : 'days'} ago`,
      tone: 'neutral',
    }
  return { label: nl ? 'Mogelijk verouderd' : 'May be stale', tone: 'warning' }
}

function RepositoryBadge({
  repository,
  locale = 'en',
}: {
  repository: RepositorySummary
  locale?: 'en' | 'nl'
}) {
  const freshness = repositoryFreshness(repository, Date.now(), locale)
  const nl = locale === 'nl'
  return (
    <div className={styles.badges} aria-label="Repository status">
      <span data-tone={repository.archived ? 'warning' : 'positive'}>
        {repository.archived
          ? nl
            ? 'Gearchiveerd'
            : 'Archived'
          : nl
            ? 'Actief'
            : 'Active'}
      </span>
      <span data-tone="neutral">
        {repository.sourceType === 'gitea'
          ? 'Gitea'
          : nl
            ? 'Handmatig'
            : 'Manual'}
      </span>
      <span data-tone={freshness.tone}>{freshness.label}</span>
    </div>
  )
}

function EmptyRepositories({
  filtered,
  canWrite,
  locale,
}: {
  readonly filtered: boolean
  readonly canWrite: boolean
  readonly locale: 'en' | 'nl'
}) {
  const copy = locale === 'nl' ? projectNl : projectEn
  return (
    <section className={styles.statePanel} aria-labelledby="empty-title">
      <p className={styles.eyebrow}>{copy.noProjects}</p>
      <h2 id="empty-title">
        {filtered ? copy.noFilterMatch : copy.addContext}
      </h2>
      <p>{filtered ? copy.resetBody : copy.emptyBody}</p>
      <div className={styles.actions}>
        {filtered ? (
          <Link className={styles.secondaryAction} href="/repositories">
            {copy.resetFilters}
          </Link>
        ) : null}
        {canWrite ? (
          <Link className={styles.primaryAction} href="/repositories/new">
            <Plus aria-hidden="true" size={16} /> {copy.addProject}
          </Link>
        ) : (
          <p className={styles.muted}>{copy.ownerOnly}</p>
        )}
      </div>
    </section>
  )
}

export function RepositoryOverview({
  model,
  locale = 'en',
}: {
  readonly model: RepositoryOverviewModel
  readonly locale?: 'en' | 'nl'
}) {
  const copy = locale === 'nl' ? projectNl : projectEn
  const filtered =
    Boolean(model.filters.q) ||
    model.filters.source !== 'all' ||
    model.filters.archived !== 'all'
  const hasGitea =
    model.status === 'ready' &&
    model.page.items.some((repository) => repository.sourceType === 'gitea')
  return (
    <div className={styles.page}>
      <header className={styles.pageHeader}>
        <div>
          <p className={styles.eyebrow}>{copy.eyebrow}</p>
          <h1>{copy.projects}</h1>
          <p>{copy.intro}</p>
        </div>
        {model.canWrite ? (
          <div className={styles.actions}>
            {hasGitea ? <RepositoryRefreshButton /> : null}
            <Link className={styles.primaryAction} href="/repositories/new">
              <Plus aria-hidden="true" size={16} /> {copy.addProject}
            </Link>
          </div>
        ) : (
          <span className={styles.readOnlyBadge}>{copy.readOnly}</span>
        )}
      </header>

      {model.warnings.length > 0 ? (
        <section className={styles.warning} role="status">
          <h2>{copy.ignored}</h2>
          <ul>
            {model.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <form className={styles.filters} action="/repositories" method="get">
        <div className={styles.searchField}>
          <label htmlFor="repository-search">{copy.search}</label>
          <input
            id="repository-search"
            name="q"
            type="search"
            maxLength={200}
            defaultValue={model.filters.q}
            placeholder={copy.searchPlaceholder}
          />
        </div>
        <div>
          <label htmlFor="repository-source">{copy.source}</label>
          <select
            id="repository-source"
            name="source"
            defaultValue={model.filters.source}
          >
            <option value="all">{copy.allSources}</option>
            <option value="manual">{copy.manual}</option>
            <option value="gitea">Gitea</option>
          </select>
        </div>
        <div>
          <label htmlFor="repository-lifecycle">{copy.status}</label>
          <select
            id="repository-lifecycle"
            name="archived"
            defaultValue={
              model.filters.archived === 'all'
                ? 'all'
                : model.filters.archived === 'archived'
                  ? 'true'
                  : 'false'
            }
          >
            <option value="all">{copy.allStatuses}</option>
            <option value="false">{copy.active}</option>
            <option value="true">{copy.archived}</option>
          </select>
        </div>
        <button type="submit">{copy.applyFilters}</button>
        {filtered ? <Link href="/repositories">{copy.clear}</Link> : null}
      </form>

      {model.status === 'degraded' ? (
        <section
          className={styles.statePanel}
          aria-labelledby="degraded-title"
          role="status"
        >
          <p className={styles.eyebrow}>{copy.serviceProblem}</p>
          <h2 id="degraded-title">{copy.unavailable}</h2>
          <p>{copy.safeFailure}</p>
          <Link
            className={styles.primaryAction}
            href={repositoryListHref(model.filters)}
          >
            {copy.retry}
          </Link>
        </section>
      ) : model.page.items.length === 0 ? (
        <EmptyRepositories
          filtered={filtered}
          canWrite={model.canWrite}
          locale={locale}
        />
      ) : (
        <section aria-labelledby="repository-results-title">
          <div className={styles.resultsHeader}>
            <div>
              <p className={styles.eyebrow}>{copy.available}</p>
              <h2 id="repository-results-title">
                {model.page.items.length}{' '}
                {model.page.items.length === 1
                  ? copy.project
                  : copy.projectsLower}
              </h2>
            </div>
            <p>{copy.contextOnly}</p>
          </div>
          <ul className={styles.repositoryGrid}>
            {model.page.items.map((repository) => (
              <li key={repository.id}>
                <article className={styles.repositoryCard}>
                  <RepositoryBadge repository={repository} locale={locale} />
                  <h3>
                    <Link href={repositoryDetailHref(repository.id)}>
                      {repository.displayName}
                    </Link>
                  </h3>
                  <dl className={styles.cardFacts}>
                    <div>
                      <dt>{copy.defaultBranch}</dt>
                      <dd>{repository.defaultBranch ?? copy.notSpecified}</dd>
                    </div>
                    <div>
                      <dt>{copy.profileVersion}</dt>
                      <dd>
                        {repository.currentProfileRevision === null
                          ? copy.notAvailable
                          : `r${repository.currentProfileRevision}`}
                      </dd>
                    </div>
                    <div>
                      <dt>{copy.updated}</dt>
                      <dd>
                        <time dateTime={repository.updatedAt}>
                          {displayTimestamp(repository.updatedAt)}
                        </time>
                      </dd>
                    </div>
                    {repository.lastSnapshotAt ? (
                      <div>
                        <dt>{copy.lastRefresh}</dt>
                        <dd>
                          <time
                            dateTime={repository.lastSnapshotAt}
                            title={repository.lastSnapshotAt}
                          >
                            {displayTimestamp(repository.lastSnapshotAt)}
                          </time>
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  <div className={styles.actions}>
                    <Link
                      className={styles.cardLink}
                      href={repositoryDetailHref(repository.id)}
                    >
                      {copy.viewProject}{' '}
                      <ArrowRight aria-hidden="true" size={15} />
                    </Link>
                    {model.canWrite && repository.sourceType === 'gitea' ? (
                      <RepositoryRefreshButton repositoryId={repository.id} />
                    ) : null}
                  </div>
                </article>
              </li>
            ))}
          </ul>
          {model.page.nextCursor ? (
            <nav className={styles.pagination} aria-label="Repository pages">
              <Link
                className={styles.secondaryAction}
                href={repositoryListHref(model.filters, model.page.nextCursor)}
              >
                {copy.nextPage} <ArrowRight aria-hidden="true" size={15} />
              </Link>
            </nav>
          ) : null}
        </section>
      )}
    </div>
  )
}

const projectEn = {
  search: 'Search projects',
  searchPlaceholder: 'Project name',
  noProjects: 'No projects',
  noFilterMatch: 'No projects match these filters.',
  addContext: 'Add reusable project context.',
  resetBody: 'Reset the filters to review every accessible project.',
  emptyBody:
    'A project stores real commands, protected paths and safeguards without requiring a Gitea connection.',
  resetFilters: 'Reset filters',
  addProject: 'Add project',
  ownerOnly: 'An owner or editor can add projects.',
  eyebrow: 'Project context',
  projects: 'Projects',
  intro:
    'Choose a project to review its current context or start a governed task.',
  readOnly: 'Read-only access',
  ignored: 'Some URL filters were ignored',
  source: 'Source',
  allSources: 'All sources',
  manual: 'Manual',
  status: 'Status',
  allStatuses: 'Active and archived',
  active: 'Active',
  archived: 'Archived',
  applyFilters: 'Apply filters',
  clear: 'Clear',
  serviceProblem: 'Project service unavailable',
  unavailable: 'Projects are temporarily unavailable.',
  safeFailure:
    'No commands were run and no project data was changed. Try again shortly.',
  retry: 'Retry',
  available: 'Available projects',
  project: 'project',
  projectsLower: 'projects',
  contextOnly: 'Stored commands are context only and are never executed here.',
  defaultBranch: 'Default branch',
  notSpecified: 'Not specified',
  profileVersion: 'Context version',
  notAvailable: 'Not available',
  updated: 'Updated',
  lastRefresh: 'Last refresh',
  viewProject: 'View project',
  nextPage: 'Next page',
} as const

const projectNl: Record<keyof typeof projectEn, string> = {
  search: 'Projecten zoeken',
  searchPlaceholder: 'Projectnaam',
  noProjects: 'Geen projecten',
  noFilterMatch: 'Geen projecten passen bij deze filters.',
  addContext: 'Voeg herbruikbare projectgegevens toe.',
  resetBody: 'Wis de filters om alle beschikbare projecten te bekijken.',
  emptyBody:
    'Een project bewaart echte commando’s, beschermde paden en veiligheidsregels zonder dat Gitea verplicht is.',
  resetFilters: 'Filters wissen',
  addProject: 'Project toevoegen',
  ownerOnly: 'Een eigenaar of bewerker kan projecten toevoegen.',
  eyebrow: 'Projectgegevens',
  projects: 'Projecten',
  intro:
    'Kies een project om de actuele gegevens te bekijken of een gecontroleerde taak te starten.',
  readOnly: 'Alleen-lezen',
  ignored: 'Sommige URL-filters zijn genegeerd',
  source: 'Bron',
  allSources: 'Alle bronnen',
  manual: 'Handmatig',
  status: 'Status',
  allStatuses: 'Actief en gearchiveerd',
  active: 'Actief',
  archived: 'Gearchiveerd',
  applyFilters: 'Filters toepassen',
  clear: 'Wissen',
  serviceProblem: 'Projectdienst niet beschikbaar',
  unavailable: 'Projecten zijn tijdelijk niet beschikbaar.',
  safeFailure:
    'Er zijn geen commando’s uitgevoerd en geen projectgegevens gewijzigd. Probeer het zo opnieuw.',
  retry: 'Opnieuw proberen',
  available: 'Beschikbare projecten',
  project: 'project',
  projectsLower: 'projecten',
  contextOnly:
    'Bewaarde commando’s dienen alleen als context en worden hier nooit uitgevoerd.',
  defaultBranch: 'Standaardbranch',
  notSpecified: 'Niet opgegeven',
  profileVersion: 'Contextversie',
  notAvailable: 'Niet beschikbaar',
  updated: 'Bijgewerkt',
  lastRefresh: 'Laatst vernieuwd',
  viewProject: 'Project bekijken',
  nextPage: 'Volgende pagina',
}

interface DetailListProps {
  readonly title: string
  readonly values: readonly string[]
  readonly empty: string
}

function DetailList({ title, values, empty }: DetailListProps) {
  return (
    <section className={styles.panel}>
      <h2>{title}</h2>
      {values.length > 0 ? (
        <ul className={styles.valueList}>
          {values.map((value) => (
            <li key={value}>{value}</li>
          ))}
        </ul>
      ) : (
        <p className={styles.muted}>{empty}</p>
      )}
    </section>
  )
}

function renderValue(value: unknown): string {
  if (typeof value === 'string') return value
  return JSON.stringify(value) ?? 'None'
}

function localizedContractValue(value: string, nl: boolean): string {
  if (!nl) return value
  return (
    {
      allow: 'Toestaan',
      deny: 'Niet toestaan',
      review: 'Beoordeling vereist',
      preserve: 'Behouden',
      required: 'Verplicht',
      optional: 'Optioneel',
      forbidden: 'Verboden',
      'read-only': 'Alleen-lezen',
      none: 'Geen',
    }[value] ?? value
  )
}

export function RepositoryDetail({
  repository,
  current,
  canWrite,
  locale = 'en',
}: {
  readonly repository: RepositorySummary
  readonly current: RepositoryProfileRevisionResult
  readonly canWrite: boolean
  readonly locale?: 'en' | 'nl'
}) {
  const nl = locale === 'nl'
  const profile = current.revision.profile
  const repositoryBase = repositoryDetailHref(repository.id)
  const paths = profile.spec.paths
  const stackGroups = [
    [nl ? 'Talen' : 'Languages', profile.spec.stack.languages],
    ['Frameworks', profile.spec.stack.frameworks],
    [
      nl ? 'Pakketbeheerders' : 'Package managers',
      profile.spec.stack.packageManagers,
    ],
    [nl ? 'Diensten' : 'Services', profile.spec.stack.services ?? []],
    [nl ? 'Wachtrijen' : 'Queues', profile.spec.stack.queues ?? []],
    ['Databases', profile.spec.stack.databases],
    [nl ? 'Uitvoeromgevingen' : 'Runtimes', profile.spec.stack.runtimes ?? []],
    [nl ? 'CI-systemen' : 'CI systems', profile.spec.stack.ciSystems ?? []],
    [nl ? 'Uitrol' : 'Deployment', profile.spec.stack.deploymentTypes],
    [
      nl ? 'Testframeworks' : 'Test frameworks',
      profile.spec.stack.testFrameworks,
    ],
  ] as const
  return (
    <div className={styles.page}>
      <Link className={styles.backLink} href="/repositories">
        ← {nl ? 'Terug naar projecten' : 'Back to projects'}
      </Link>
      <article>
        <header className={styles.detailHero}>
          <div>
            <RepositoryBadge repository={repository} locale={locale} />
            <p className={styles.eyebrow}>{profile.spec.repositoryType}</p>
            <h1>{repository.displayName}</h1>
            <p>
              {nl
                ? 'Actuele projectcontext, versie'
                : 'Current project context, version'}{' '}
              {current.revision.revisionNumber}.
            </p>
          </div>
          <div className={styles.actions}>
            {canWrite ? (
              <Link
                className={styles.primaryAction}
                href={`${repositoryBase}/profile`}
              >
                <Pencil aria-hidden="true" size={15} />{' '}
                {nl ? 'Projectgegevens bewerken' : 'Edit project context'}
              </Link>
            ) : (
              <span className={styles.readOnlyBadge}>
                {nl ? 'Alleen-lezen' : 'Read-only access'}
              </span>
            )}
            <Link
              className={styles.secondaryAction}
              href={`/composer/new?repository=${encodeURIComponent(repository.id)}`}
            >
              {nl ? 'Taak maken' : 'Create task'}
            </Link>
          </div>
        </header>

        <section
          className={styles.identityStrip}
          aria-label={nl ? 'Projectoverzicht' : 'Project overview'}
        >
          <div>
            <GitBranch aria-hidden="true" size={18} />
            <span>{nl ? 'Standaardbranch' : 'Default branch'}</span>
            <strong>
              {repository.defaultBranch ??
                (nl ? 'Niet opgegeven' : 'Not specified')}
            </strong>
          </div>
          <div>
            <History aria-hidden="true" size={18} />
            <span>{nl ? 'Vastgelegd' : 'Captured'}</span>
            <strong>
              <time dateTime={current.revision.createdAt}>
                {displayTimestamp(current.revision.createdAt)}
              </time>
            </strong>
          </div>
          <div>
            <ShieldCheck aria-hidden="true" size={18} />
            <span>{nl ? 'Bron' : 'Source'}</span>
            <strong>{profile.metadata.source}</strong>
          </div>
        </section>

        <details className={styles.technicalDetails}>
          <summary>
            {nl
              ? 'Technische projectdetails tonen'
              : 'Show technical project details'}
          </summary>
          <div className={styles.detailGrid}>
            <section className={`${styles.panel} ${styles.wide}`}>
              <h2>{nl ? 'Technische stack' : 'Technology stack'}</h2>
              <dl className={styles.stackGrid}>
                {stackGroups.map(([label, values]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                      {values.length > 0
                        ? values.join(', ')
                        : nl
                          ? 'Niet opgegeven'
                          : 'Not declared'}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>

            <section className={`${styles.panel} ${styles.wide}`}>
              <div className={styles.panelHeading}>
                <div>
                  <p className={styles.eyebrow}>
                    {nl ? 'Alleen context' : 'Context only'}
                  </p>
                  <h2>{nl ? 'Commandoregister' : 'Command registry'}</h2>
                </div>
                <TerminalSquare aria-hidden="true" size={22} />
              </div>
              <p className={styles.inertCallout}>
                {nl
                  ? 'Commando’s worden uitsluitend als niet-uitvoerbare taakcontext bewaard. DevRunbook voert in de MVP geen projectcommando’s uit.'
                  : 'Commands are stored as inert prompt context. DevRunbook does not run repository commands in the MVP.'}
              </p>
              {profile.spec.commands.length > 0 ? (
                <div className={styles.tableScroll}>
                  <table>
                    <caption className="drb-visually-hidden">
                      {nl
                        ? 'Opgegeven projectcommando’s'
                        : 'Declared repository commands'}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">{nl ? 'Rol' : 'Role'}</th>
                        <th scope="col">{nl ? 'Commando' : 'Command text'}</th>
                        <th scope="col">
                          {nl ? 'Werkmap' : 'Working directory'}
                        </th>
                        <th scope="col">
                          {nl ? 'Bewijsstatus' : 'Evidence state'}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {profile.spec.commands.map((command) => (
                        <tr key={command.id}>
                          <th scope="row">{command.role}</th>
                          <td>
                            <code>{command.command}</code>
                          </td>
                          <td>
                            <code>{command.workingDirectory}</code>
                          </td>
                          <td>
                            {command.confirmed
                              ? nl
                                ? 'Bevestigd'
                                : 'Confirmed'
                              : nl
                                ? 'Niet bevestigd'
                                : 'Unconfirmed'}{' '}
                            ·{' '}
                            {command.safeForAgentSuggestion
                              ? nl
                                ? 'voorstelbaar'
                                : 'suggestible'
                              : nl
                                ? 'beoordeling vereist'
                                : 'review required'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className={styles.muted}>
                  {nl
                    ? 'Er zijn geen commando’s opgegeven.'
                    : 'No commands are declared.'}
                </p>
              )}
            </section>

            <DetailList
              title={nl ? 'Beschermde paden' : 'Protected paths'}
              values={paths.protected}
              empty={
                nl
                  ? 'Er zijn geen beschermde paden opgegeven.'
                  : 'No protected paths are declared.'
              }
            />
            <DetailList
              title={nl ? 'Uitgesloten paden' : 'Excluded paths'}
              values={paths.excluded}
              empty={
                nl
                  ? 'Er zijn geen uitgesloten paden opgegeven.'
                  : 'No excluded paths are declared.'
              }
            />
            <DetailList
              title={nl ? 'Gegenereerde paden' : 'Generated paths'}
              values={paths.generated}
              empty={
                nl
                  ? 'Er zijn geen gegenereerde paden opgegeven.'
                  : 'No generated paths are declared.'
              }
            />

            <section className={styles.panel}>
              <div className={styles.panelHeading}>
                <h2>{nl ? 'Beleid' : 'Policies'}</h2>
                <LockKeyhole aria-hidden="true" size={21} />
              </div>
              <dl className={styles.policyList}>
                <div>
                  <dt>
                    {nl
                      ? 'Achterwaartse compatibiliteit'
                      : 'Backward compatibility'}
                  </dt>
                  <dd>
                    {profile.spec.policies.preserveBackwardCompatibility
                      ? nl
                        ? 'Behouden'
                        : 'Preserve'
                      : nl
                        ? 'Wijziging toegestaan'
                        : 'Change allowed'}
                  </dd>
                </div>
                <div>
                  <dt>{nl ? 'Afhankelijkheden' : 'Dependencies'}</dt>
                  <dd>
                    {localizedContractValue(
                      profile.spec.policies.newDependencies,
                      nl,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{nl ? 'Git-schrijfacties' : 'Git writes'}</dt>
                  <dd>
                    {localizedContractValue(profile.spec.policies.gitWrite, nl)}
                  </dd>
                </div>
                <div>
                  <dt>{nl ? 'Migraties' : 'Migrations'}</dt>
                  <dd>
                    {localizedContractValue(
                      profile.spec.policies.migrations,
                      nl,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{nl ? 'Netwerk' : 'Network'}</dt>
                  <dd>
                    {localizedContractValue(
                      profile.spec.policies.networkAccess,
                      nl,
                    )}
                  </dd>
                </div>
                <div>
                  <dt>{nl ? 'Productiegegevens' : 'Production data'}</dt>
                  <dd>
                    {localizedContractValue(
                      profile.spec.policies.productionDataAccess,
                      nl,
                    )}
                  </dd>
                </div>
              </dl>
            </section>

            <section className={`${styles.panel} ${styles.wide}`}>
              <div className={styles.panelHeading}>
                <h2>
                  {nl
                    ? 'Brongegevens en handmatige correcties'
                    : 'Source facts and manual overrides'}
                </h2>
                <Database aria-hidden="true" size={21} />
              </div>
              {(profile.spec.sourceFacts?.length ?? 0) === 0 &&
              (profile.spec.manualOverrides?.length ?? 0) === 0 ? (
                <p className={styles.muted}>
                  {nl
                    ? 'Dit handmatige profiel bevat geen geïmporteerde waarnemingen of correcties.'
                    : 'This manual profile has no imported observations or overrides.'}
                </p>
              ) : (
                <div className={styles.provenanceGrid}>
                  <section>
                    <h3>{nl ? 'Waargenomen gegevens' : 'Observed facts'}</h3>
                    <ul>
                      {(profile.spec.sourceFacts ?? []).map((fact, index) => (
                        <li key={`${fact.path}-${index}`}>
                          <code>{fact.path}</code>
                          <span>{renderValue(fact.value)}</span>
                          <small>
                            {fact.source} · {fact.evidence.join(', ')}
                          </small>
                        </li>
                      ))}
                    </ul>
                  </section>
                  <section>
                    <h3>{nl ? 'Handmatige correcties' : 'Manual overrides'}</h3>
                    <ul>
                      {(profile.spec.manualOverrides ?? []).map(
                        (override, index) => (
                          <li key={`${override.path}-${index}`}>
                            <code>{override.path}</code>
                            <span>{renderValue(override.value)}</span>
                            <small>
                              {nl ? 'waargenomen' : 'observed'}{' '}
                              {renderValue(override.observedValue)} ·{' '}
                              {nl ? 'bevestigd' : 'confirmed'}{' '}
                              {displayTimestamp(override.confirmedAt)}
                            </small>
                          </li>
                        ),
                      )}
                    </ul>
                  </section>
                </div>
              )}
            </section>

            <section className={`${styles.panel} ${styles.wide}`}>
              <div className={styles.panelHeading}>
                <div>
                  <p className={styles.eyebrow}>
                    {nl ? 'Onveranderlijk bewijs' : 'Immutable evidence'}
                  </p>
                  <h2>{nl ? 'Revisie en export' : 'Revision and export'}</h2>
                </div>
                <FileCode2 aria-hidden="true" size={22} />
              </div>
              <dl className={styles.digestFacts}>
                <div>
                  <dt>{nl ? 'Revisie' : 'Revision'}</dt>
                  <dd>{current.revision.revisionNumber}</dd>
                </div>
                <div>
                  <dt>{nl ? 'Inhoudsdigest' : 'Content digest'}</dt>
                  <dd>
                    <code>sha256:{current.revision.contentDigest}</code>
                  </dd>
                </div>
              </dl>
              <div className={styles.actions}>
                <a
                  className={styles.secondaryAction}
                  href={`/api/v1/repositories/${encodeURIComponent(repository.id)}/profile/export?format=yaml`}
                >
                  <Download aria-hidden="true" size={15} /> Export YAML
                </a>
                <a
                  className={styles.secondaryAction}
                  href={`/api/v1/repositories/${encodeURIComponent(repository.id)}/profile/export?format=json`}
                >
                  <Download aria-hidden="true" size={15} /> Export JSON
                </a>
              </div>
            </section>
          </div>
        </details>
      </article>
    </div>
  )
}

export function RepositoryDetailDegraded({
  locale = 'en',
}: {
  readonly locale?: 'en' | 'nl'
}) {
  const nl = locale === 'nl'
  return (
    <div className={styles.page}>
      <Link className={styles.backLink} href="/repositories">
        ← {nl ? 'Terug naar projecten' : 'Back to repositories'}
      </Link>
      <section className={styles.statePanel} role="status">
        <p className={styles.eyebrow}>
          {nl
            ? 'Projectdienst beperkt beschikbaar'
            : 'Repository service degraded'}
        </p>
        <h1>
          {nl
            ? 'De projectgegevens zijn tijdelijk niet beschikbaar.'
            : 'Profile details are temporarily unavailable.'}
        </h1>
        <p>
          {nl
            ? 'Er zijn geen commando’s uitgevoerd en er zijn geen projectgegevens gewijzigd.'
            : 'No commands were run and no repository data was changed.'}
        </p>
        <Link className={styles.primaryAction} href="/repositories">
          {nl ? 'Terug naar projecten' : 'Return to repositories'}
        </Link>
      </section>
    </div>
  )
}
