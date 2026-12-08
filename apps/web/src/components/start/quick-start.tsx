'use client'

import { ArrowRight, Cable, LoaderCircle, Search, Star } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'

import {
  initialInputs,
  type ComposerPlaybookModel,
} from '../composer/composer-model'
import { quickTaskInputDefaults, rankQuickProjects } from './quick-start-model'
import type { quickTaskDefinitions } from './quick-start-model'
import { recordSimpleFlowMetric } from './simple-flow-metrics'
import type { SupportedLocale } from '../presentation/presentation-model'
import {
  localizedTask,
  matchesLocalizedTask,
  quickStartCopy,
} from './quick-start-copy'
import styles from './quick-start.module.css'

interface QuickRepository {
  readonly id: string
  readonly revisionId: string
  readonly name: string
  readonly source: 'manual' | 'gitea'
  readonly updatedAt: string
  readonly lastSnapshotAt: string | null
}

interface QuickTask {
  readonly definition: (typeof quickTaskDefinitions)[number]
  readonly playbook: ComposerPlaybookModel
}

interface QuickRepositoryPreference {
  readonly repositoryId: string
  readonly favorite: boolean
  readonly lastUsedAt: string | null
}

export function QuickStart({
  repositories,
  tasks,
  canWrite,
  preferences,
  locale,
}: {
  readonly repositories: readonly QuickRepository[]
  readonly tasks: readonly QuickTask[]
  readonly canWrite: boolean
  readonly preferences: readonly QuickRepositoryPreference[]
  readonly locale: SupportedLocale
}) {
  const router = useRouter()
  const copy = quickStartCopy[locale]
  const flowStartedAt = useRef(Date.now())
  const recentProjectIds = useMemo(
    () =>
      [...preferences]
        .filter((preference) => preference.lastUsedAt !== null)
        .sort((left, right) =>
          right.lastUsedAt!.localeCompare(left.lastUsedAt!),
        )
        .map((preference) => preference.repositoryId),
    [preferences],
  )
  const initialRepositoryId =
    recentProjectIds.find((id) =>
      repositories.some((repository) => repository.id === id),
    ) ?? (repositories.length === 1 ? repositories[0]!.id : '')
  const [repositoryId, setRepositoryId] = useState(initialRepositoryId)
  const [taskSlug, setTaskSlug] = useState('')
  const [taskStatement, setTaskStatement] = useState('')
  const [query, setQuery] = useState('')
  const [projectQuery, setProjectQuery] = useState('')
  const [showAllProjects, setShowAllProjects] = useState(false)
  const [favoriteProjects, setFavoriteProjects] = useState<readonly string[]>(
    preferences
      .filter((preference) => preference.favorite)
      .map((preference) => preference.repositoryId),
  )
  const [state, setState] = useState<'idle' | 'creating' | 'failed'>('idle')
  const [message, setMessage] = useState('')
  const visibleTasks = useMemo(
    () =>
      tasks.filter((task) =>
        matchesLocalizedTask(locale, task.definition, query),
      ),
    [locale, query, tasks],
  )
  useEffect(() => recordSimpleFlowMetric('viewed'), [])
  const visibleRepositories = useMemo(() => {
    const filtered = rankQuickProjects(
      repositories,
      projectQuery,
      favoriteProjects,
      recentProjectIds,
    )
    return showAllProjects || projectQuery.trim()
      ? filtered
      : filtered.slice(0, 5)
  }, [
    favoriteProjects,
    projectQuery,
    recentProjectIds,
    repositories,
    showAllProjects,
  ])
  const selectedRepository = repositories.find(
    (repository) => repository.id === repositoryId,
  )
  const selectedTask = tasks.find((task) => task.playbook.slug === taskSlug)
  const staleContext =
    selectedRepository?.source === 'gitea' &&
    selectedTask &&
    (!selectedRepository.lastSnapshotAt ||
      Date.now() - Date.parse(selectedRepository.lastSnapshotAt) > 86_400_000)

  async function start() {
    if (!selectedRepository || !selectedTask || !canWrite) return
    setState('creating')
    setMessage('')
    void fetch('/api/v1/repository-preferences', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        repositoryId: selectedRepository.id,
        markUsed: true,
      }),
    }).catch(() => undefined)
    try {
      const response = await fetch('/api/v1/compositions/drafts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          playbook: {
            slug: selectedTask.playbook.slug,
            version: selectedTask.playbook.version,
          },
          repositoryProfileRevisionId: selectedRepository.revisionId,
          workMode: selectedTask.playbook.defaultMode,
          autonomyLevel: selectedTask.playbook.defaultAutonomy,
          inputs: {
            ...initialInputs(selectedTask.playbook),
            ...quickTaskInputDefaults(
              selectedTask.playbook.slug,
              taskStatement,
            ),
          },
          scopeOverrides: { repositoryWideRead: true },
          outputFormat: 'prompt',
        }),
      })
      const body = (await response.json().catch(() => null)) as {
        readonly id?: unknown
      } | null
      if (response.status === 401) {
        window.location.assign('/login?returnTo=%2Fstart')
        return
      }
      if (!response.ok || typeof body?.id !== 'string') {
        throw new Error('draft unavailable')
      }
      recordSimpleFlowMetric(
        'draft_created',
        selectedTask.playbook.slug,
        Date.now() - flowStartedAt.current,
      )
      router.push(`/composer/${encodeURIComponent(body.id)}?simple=1`)
    } catch {
      setState('failed')
      setMessage(copy.startFailed)
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div>
          <p className={styles.eyebrow}>{copy.eyebrow}</p>
          <h1>{copy.title}</h1>
          <p>{copy.intro}</p>
        </div>
        <Link className={styles.advancedLink} href="/library">
          {copy.advanced}
        </Link>
      </header>

      <div className={styles.grid}>
        <section className={styles.panel} aria-labelledby="project-title">
          <div className={styles.panelHeader}>
            <div>
              <h2 id="project-title">{copy.chooseProject}</h2>
              <p>{copy.projectHelp}</p>
            </div>
            <span className={styles.step}>1</span>
          </div>
          {repositories.length ? (
            <>
              <label
                className="drb-visually-hidden"
                htmlFor="quick-project-search"
              >
                {copy.searchProjects}
              </label>
              <div className={styles.searchField}>
                <Search aria-hidden="true" size={18} />
                <input
                  className={styles.search}
                  id="quick-project-search"
                  onChange={(event) => setProjectQuery(event.target.value)}
                  placeholder={copy.searchProjects}
                  type="search"
                  value={projectQuery}
                />
              </div>
              <div className={styles.repositoryList}>
                {visibleRepositories.map((repository) => (
                  <div className={styles.projectChoice} key={repository.id}>
                    <label className={styles.choice}>
                      <input
                        checked={repositoryId === repository.id}
                        name="repository"
                        onChange={() => setRepositoryId(repository.id)}
                        type="radio"
                      />
                      <span>
                        <strong>{repository.name}</strong>
                        <small>
                          {repository.source === 'gitea'
                            ? copy.synced
                            : copy.manual}
                        </small>
                      </span>
                    </label>
                    <button
                      aria-label={`${favoriteProjects.includes(repository.id) ? copy.removeFavorite : copy.addFavorite} ${repository.name} ${favoriteProjects.includes(repository.id) ? copy.from : copy.to} ${copy.favorites}`}
                      aria-pressed={favoriteProjects.includes(repository.id)}
                      className={styles.favorite}
                      onClick={() => {
                        const previous = favoriteProjects
                        const next = favoriteProjects.includes(repository.id)
                          ? favoriteProjects.filter(
                              (id) => id !== repository.id,
                            )
                          : [...favoriteProjects, repository.id]
                        setFavoriteProjects(next)
                        void fetch('/api/v1/repository-preferences', {
                          method: 'PATCH',
                          headers: { 'content-type': 'application/json' },
                          body: JSON.stringify({
                            repositoryId: repository.id,
                            favorite: next.includes(repository.id),
                          }),
                        })
                          .then((response) => {
                            if (!response.ok) throw new Error('save failed')
                          })
                          .catch(() => {
                            setFavoriteProjects(previous)
                            setMessage(copy.favoriteFailed)
                          })
                      }}
                      type="button"
                    >
                      <Star aria-hidden="true" size={18} />
                    </button>
                  </div>
                ))}
              </div>
              {!projectQuery && repositories.length > 5 ? (
                <button
                  className={styles.showAll}
                  onClick={() => setShowAllProjects((shown) => !shown)}
                  type="button"
                >
                  {showAllProjects
                    ? copy.showRecent
                    : `${copy.allProjects} (${repositories.length})`}
                </button>
              ) : null}
            </>
          ) : (
            <div className={styles.empty}>
              <Cable aria-hidden="true" />
              <h2>{canWrite ? copy.connectTitle : copy.readOnlyEmptyTitle}</h2>
              <p>{canWrite ? copy.connectHelp : copy.readOnlyEmptyHelp}</p>
              <Link
                href={
                  canWrite
                    ? '/settings/integrations/gitea/new'
                    : '/repositories'
                }
              >
                {canWrite ? copy.connect : copy.viewProjects}{' '}
                <ArrowRight aria-hidden="true" size={16} />
              </Link>
            </div>
          )}
        </section>

        <section className={styles.panel} aria-labelledby="task-title">
          <div className={styles.panelHeader}>
            <div>
              <h2 id="task-title">{copy.chooseTask}</h2>
              <p>{copy.taskHelp}</p>
            </div>
            <span className={styles.step}>2</span>
          </div>
          <label className="drb-visually-hidden" htmlFor="quick-task-search">
            {copy.searchTasks}
          </label>
          <div>
            <input
              className={styles.search}
              id="quick-task-search"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={copy.taskPlaceholder}
              type="search"
              value={query}
            />
          </div>
          <div className={styles.taskList}>
            {visibleTasks.map(({ definition, playbook }) => {
              const taskCopy = localizedTask(locale, definition)
              return (
                <label className={styles.choice} key={playbook.slug}>
                  <input
                    checked={taskSlug === playbook.slug}
                    name="task"
                    onChange={() => setTaskSlug(playbook.slug)}
                    type="radio"
                  />
                  <span>
                    <strong>{taskCopy.title}</strong>
                    <small>{taskCopy.description}</small>
                  </span>
                </label>
              )
            })}
          </div>
          <label htmlFor="quick-task-statement">
            {copy.describe}
            <span>{copy.secretWarning}</span>
          </label>
          <textarea
            className={styles.search}
            id="quick-task-statement"
            maxLength={4000}
            onChange={(event) => setTaskStatement(event.target.value)}
            placeholder={copy.statementPlaceholder}
            rows={4}
            value={taskStatement}
          />
        </section>
      </div>

      <section className={styles.launch} aria-live="polite">
        <div>
          <strong>
            {selectedRepository?.name ?? copy.chooseProject}
            {selectedTask
              ? ` · ${localizedTask(locale, selectedTask.definition).title}`
              : ''}
          </strong>
          <span className={state === 'failed' ? styles.error : undefined}>
            {message ||
              (selectedRepository && selectedTask && taskStatement.trim()
                ? copy.ready
                : copy.chooseBoth)}
          </span>
          {staleContext ? (
            <span className={styles.warning} role="status">
              {copy.staleContext(
                selectedRepository.lastSnapshotAt
                  ? new Intl.DateTimeFormat(locale, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(new Date(selectedRepository.lastSnapshotAt))
                  : null,
              )}
            </span>
          ) : null}
        </div>
        <button
          disabled={
            !selectedRepository ||
            !selectedTask ||
            !taskStatement.trim() ||
            !canWrite ||
            state === 'creating'
          }
          onClick={() => void start()}
          type="button"
        >
          {state === 'creating' ? (
            <LoaderCircle aria-hidden="true" />
          ) : (
            <ArrowRight aria-hidden="true" />
          )}
          {state === 'creating' ? copy.preparing : copy.continue}
        </button>
      </section>
    </div>
  )
}
