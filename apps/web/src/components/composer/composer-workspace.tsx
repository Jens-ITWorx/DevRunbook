'use client'

import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  FileLock2,
  LoaderCircle,
  ShieldAlert,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { ComposerInputControl } from './composer-input-control'
import { recordSimpleFlowMetric } from '../start/simple-flow-metrics'
import {
  composerSteps,
  draftEtag,
  errorMessages,
  hasUsableInputValue,
  idempotencyKey,
  inputControlId,
  simpleInputCopy,
  simpleInputMessage,
  simpleReviewValue,
  splitLines,
  splitSlugs,
  type ComposerPlaybookModel,
  type ComposerRepositoryOption,
  type CompositionRequestModel,
  type DraftEnvelope,
  type PreviewModel,
} from './composer-model'
import styles from './composer-workspace.module.css'
import type { SupportedLocale } from '../presentation/presentation-model'
import { simpleComposerCopy } from './simple-composer-copy'

type SaveState =
  | 'saved'
  | 'unsaved'
  | 'saving'
  | 'conflict'
  | 'offline'
  | 'session-expired'
  | 'error'

interface ComposerWorkspaceProps {
  readonly initialDraft: DraftEnvelope
  readonly initialEtag: string
  readonly playbook: ComposerPlaybookModel
  readonly repositories: readonly ComposerRepositoryOption[]
  readonly canWrite: boolean
  readonly simpleMode?: boolean
  readonly locale?: SupportedLocale
}

function isPreview(value: unknown): value is PreviewModel {
  if (value === null || typeof value !== 'object') return false
  const item = value as Readonly<Record<string, unknown>>
  return (
    typeof item.renderedPrompt === 'string' &&
    typeof item.renderDigest === 'string' &&
    Array.isArray(item.lintFindings) &&
    Array.isArray(item.blocks) &&
    Array.isArray(item.provenance)
  )
}

function isDraft(value: unknown): value is DraftEnvelope {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as DraftEnvelope).id === 'string' &&
    typeof (value as DraftEnvelope).revision === 'number' &&
    typeof (value as DraftEnvelope).request === 'object'
  )
}

function saveLabel(state: SaveState, locale: SupportedLocale): string {
  const labels: Record<SupportedLocale, Record<SaveState, string>> = {
    en: {
      saved: 'Saved',
      unsaved: 'Local unsaved changes',
      saving: 'Autosaving…',
      conflict: 'Server conflict — review required',
      offline: 'Offline — changes remain local',
      'session-expired': 'Session expired — changes remain local',
      error: 'Autosave unavailable — changes remain local',
    },
    nl: {
      saved: 'Opgeslagen',
      unsaved: 'Lokale wijzigingen niet opgeslagen',
      saving: 'Automatisch opslaan…',
      conflict: 'Serverconflict — beoordeling vereist',
      offline: 'Offline — wijzigingen blijven lokaal',
      'session-expired': 'Sessie verlopen — wijzigingen blijven lokaal',
      error:
        'Automatisch opslaan niet beschikbaar — wijzigingen blijven lokaal',
    },
  }
  return labels[locale][state]
}

function presentCanonicalValue(value: string, locale: SupportedLocale): string {
  if (locale !== 'nl') return value
  return (
    {
      observe: 'observeren',
      diagnose: 'diagnosticeren',
      plan: 'plannen',
      implement: 'implementeren',
      verify: 'verifiëren',
      repair: 'herstellen',
      ready: 'gereed',
      blocked: 'geblokkeerd',
      pending: 'in behandeling',
      compatible: 'compatibel',
      incompatible: 'niet compatibel',
      stable: 'stabiel',
      draft: 'concept',
      deprecated: 'verouderd',
      simple: 'eenvoudig',
      expert: 'expert',
    }[value] ?? value
  )
}

export function ComposerWorkspace({
  initialDraft,
  initialEtag,
  playbook,
  repositories,
  canWrite,
  simpleMode = false,
  locale = 'en',
}: ComposerWorkspaceProps) {
  const router = useRouter()
  const nl = locale === 'nl'
  const t = (english: string, dutch: string) => (nl ? dutch : english)
  const simpleCopy = simpleComposerCopy[locale]
  const [request, setRequest] = useState(initialDraft.request)
  const [etag, setEtag] = useState(initialEtag)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [persistedRenderDigest, setPersistedRenderDigest] = useState(
    initialDraft.lastRenderDigest,
  )
  const [previewDigest, setPreviewDigest] = useState<string | null>(
    initialDraft.lastRenderDigest,
  )
  const [preview, setPreview] = useState<PreviewModel | null>(null)
  const [previewState, setPreviewState] = useState<
    'loading' | 'ready' | 'error'
  >('loading')
  const [messages, setMessages] = useState<readonly string[]>([])
  const [stepIndex, setStepIndex] = useState(simpleMode ? 2 : 0)
  const [advancedMode, setAdvancedMode] = useState(!simpleMode)
  const [compactPane, setCompactPane] = useState<
    'configure' | 'preview' | 'issues'
  >('configure')
  const [conflictEtag, setConflictEtag] = useState<string | null>(null)
  const [generating, setGenerating] = useState(false)
  const requestRef = useRef(request)
  const etagRef = useRef(etag)
  const persistedRenderDigestRef = useRef(persistedRenderDigest)
  requestRef.current = request
  etagRef.current = etag
  persistedRenderDigestRef.current = persistedRenderDigest

  function updateRequest(
    update: (current: CompositionRequestModel) => CompositionRequestModel,
  ) {
    setRequest((current) => update(current))
    setSaveState((current) => (current === 'conflict' ? 'conflict' : 'unsaved'))
    setMessages([])
  }

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (saveState !== 'saved') {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    const online = () => {
      if (saveState === 'offline') {
        setSaveState('unsaved')
        setRequest((current) => ({ ...current }))
      }
    }
    const offline = () => setSaveState('offline')
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCompactPane('configure')
    }
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      window.removeEventListener('keydown', escape)
    }
  }, [saveState])

  useEffect(() => {
    if (!canWrite || saveState !== 'unsaved') return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setSaveState('saving')
      try {
        const response = await fetch(
          `/api/v1/compositions/drafts/${encodeURIComponent(initialDraft.id)}`,
          {
            method: 'PATCH',
            headers: {
              'content-type': 'application/json',
              'if-match': etagRef.current,
            },
            body: JSON.stringify({
              repositoryProfileRevisionId:
                requestRef.current.repositoryProfileRevisionId,
              workMode: requestRef.current.workMode,
              autonomyLevel: requestRef.current.autonomyLevel,
              inputs: requestRef.current.inputs,
              scopeOverrides: requestRef.current.scopeOverrides,
              outputFormat: requestRef.current.outputFormat,
              lastRenderDigest: previewDigest,
            }),
            signal: controller.signal,
          },
        )
        const body = (await response.json().catch(() => null)) as unknown
        if (response.status === 401) {
          setSaveState('session-expired')
          return
        }
        if (response.status === 409) {
          setConflictEtag(response.headers.get('etag'))
          setSaveState('conflict')
          setMessages(errorMessages(body))
          return
        }
        if (!response.ok || !isDraft(body)) {
          setMessages(errorMessages(body))
          setSaveState('error')
          return
        }
        const nextEtag =
          response.headers.get('etag') ?? draftEtag(body.revision)
        setEtag(nextEtag)
        etagRef.current = nextEtag
        setPersistedRenderDigest(body.lastRenderDigest)
        persistedRenderDigestRef.current = body.lastRenderDigest
        setSaveState('saved')
      } catch (error) {
        if ((error as Error).name === 'AbortError') return
        setSaveState(navigator.onLine ? 'error' : 'offline')
      }
    }, 700)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [canWrite, initialDraft.id, previewDigest, request])

  useEffect(() => {
    if (!canWrite) {
      setPreviewState('ready')
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setPreviewState('loading')
      try {
        const response = await fetch('/api/v1/compositions/preview', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(request),
          signal: controller.signal,
        })
        const body = (await response.json().catch(() => null)) as unknown
        if (response.status === 401) {
          setSaveState('session-expired')
          setPreviewState('error')
          return
        }
        if (!response.ok || !isPreview(body)) {
          setMessages(errorMessages(body))
          setPreview(null)
          setPreviewDigest(null)
          setPreviewState('error')
          return
        }
        setPreview(body)
        setPreviewDigest(body.renderDigest)
        setSaveState((current) =>
          current === 'conflict' ||
          body.renderDigest === persistedRenderDigestRef.current
            ? current
            : 'unsaved',
        )
        setPreviewState('ready')
      } catch (error) {
        if ((error as Error).name === 'AbortError') return
        setPreviewState('error')
      }
    }, 400)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [canWrite, request])

  async function loadServerDraft() {
    try {
      const response = await fetch(
        `/api/v1/compositions/drafts/${encodeURIComponent(initialDraft.id)}`,
        { cache: 'no-store' },
      )
      const body = (await response.json().catch(() => null)) as unknown
      if (response.status === 401) {
        setSaveState('session-expired')
        return
      }
      if (!response.ok || !isDraft(body)) throw new Error('Draft unavailable')
      const nextEtag = response.headers.get('etag') ?? draftEtag(body.revision)
      setRequest(body.request)
      setEtag(nextEtag)
      etagRef.current = nextEtag
      setPersistedRenderDigest(body.lastRenderDigest)
      persistedRenderDigestRef.current = body.lastRenderDigest
      setPreviewDigest(body.lastRenderDigest)
      setConflictEtag(null)
      setMessages([])
      setSaveState('saved')
    } catch {
      setMessages(['The current server draft could not be loaded.'])
    }
  }

  async function rebaseLocalDraft() {
    if (!conflictEtag) return
    setEtag(conflictEtag)
    etagRef.current = conflictEtag
    setConflictEtag(null)
    setSaveState('unsaved')
    setRequest((current) => ({ ...current }))
  }

  async function generate() {
    if (
      !canWrite ||
      !preview ||
      preview.exportReadiness === 'blocked' ||
      preview.renderDigest !== persistedRenderDigest
    )
      return
    setGenerating(true)
    if (simpleMode && !advancedMode) {
      recordSimpleFlowMetric('generation_requested', playbook.slug)
    }
    setMessages([])
    try {
      const response = await fetch('/api/v1/runs', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey(
            initialDraft.id,
            preview.renderDigest,
          ),
          'x-devrunbook-draft-id': initialDraft.id,
        },
        body: JSON.stringify(request),
      })
      const body = (await response.json().catch(() => null)) as unknown
      if (response.status === 401) {
        setSaveState('session-expired')
        return
      }
      if (!response.ok) {
        setMessages(errorMessages(body))
        return
      }
      const runId =
        body !== null && typeof body === 'object' && 'id' in body
          ? String(body.id)
          : ''
      if (!runId) throw new Error('Generated task response had no id')
      router.push(`/runs/${encodeURIComponent(runId)}`)
    } catch {
      setMessages(['Immutable generation is temporarily unavailable.'])
    } finally {
      setGenerating(false)
    }
  }

  const selectedRepository = repositories.find(
    (item) => item.revisionId === request.repositoryProfileRevisionId,
  )
  const autonomyLevels = [
    'observe',
    'diagnose',
    'plan',
    'implement',
    'verify',
    'repair',
  ]
  const minimumAutonomy = autonomyLevels.indexOf(playbook.autonomyMin)
  const maximumAutonomy = autonomyLevels.indexOf(playbook.autonomyMax)
  const availableAutonomy = autonomyLevels.slice(
    Math.max(0, minimumAutonomy),
    maximumAutonomy < 0 ? autonomyLevels.length : maximumAutonomy + 1,
  )
  const blockReasons = [
    !canWrite
      ? t(
          'Viewer access cannot generate tasks.',
          'Met alleen-lezen toegang kun je geen taken genereren.',
        )
      : null,
    saveState !== 'saved'
      ? t(
          'Save or resolve the draft before generation.',
          'Sla het concept op of los het conflict op voordat je genereert.',
        )
      : null,
    previewState !== 'ready' || !preview ? simpleCopy.waitPreview : null,
    preview && preview.renderDigest !== persistedRenderDigest
      ? t(
          'Save the current deterministic preview before generation.',
          'Sla het huidige vaste voorbeeld op voordat je genereert.',
        )
      : null,
    preview?.exportReadiness === 'blocked'
      ? simpleMode && !advancedMode
        ? simpleInputMessage(
            preview.lintFindings.find((finding) => finding.severity === 'error')
              ?.message ??
              t(
                'Review the highlighted task detail before creating the task.',
                'Controleer het gemarkeerde taakdetail voordat je de taak maakt.',
              ),
            playbook.inputs,
            locale,
          )
        : t(
            'Resolve every blocking lint or compatibility finding.',
            'Los elke blokkerende lint- of compatibiliteitsbevinding op.',
          )
      : null,
  ].filter((item): item is string => item !== null)
  const currentStep = composerSteps[stepIndex]!
  const simpleInputs = playbook.inputs.filter(
    (definition) =>
      definition.required &&
      !hasUsableInputValue(request.inputs[definition.key]),
  )
  const simpleMessages = messages.map((message) =>
    simpleInputMessage(message, playbook.inputs, locale),
  )

  return (
    <div className={styles.workspace}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>
            {simpleMode && !advancedMode
              ? simpleCopy.almostReady
              : t('Governed composition draft', 'Gecontroleerd taakconcept')}
          </p>
          <h1>{playbook.title}</h1>
          {simpleMode && !advancedMode ? (
            <p>{simpleCopy.intro}</p>
          ) : (
            <p>
              {playbook.slug}@{playbook.version} ·{' '}
              {t('immutable source', 'onveranderlijke bron')}{' '}
              <code>{playbook.digest.slice(0, 12)}</code>
            </p>
          )}
        </div>
        <div className={styles.saveState} data-state={saveState} role="status">
          {saveState === 'saved' ? <Check aria-hidden="true" /> : null}
          {saveState === 'saving' ? (
            <LoaderCircle aria-hidden="true" className={styles.spin} />
          ) : null}
          {['conflict', 'error', 'session-expired', 'offline'].includes(
            saveState,
          ) ? (
            <AlertTriangle aria-hidden="true" />
          ) : null}
          <span>{saveLabel(saveState, locale)}</span>
        </div>
      </header>

      {!canWrite ? (
        <section className={styles.readOnly} role="status">
          <FileLock2 aria-hidden="true" />
          {t(
            'Read-only draft. Stored configuration and digest are visible; preview, autosave and generation requests are disabled for viewers.',
            'Concept alleen-lezen. De opgeslagen configuratie en digest zijn zichtbaar; voorbeeld, automatisch opslaan en genereren zijn uitgeschakeld.',
          )}
        </section>
      ) : null}

      {!simpleMode || advancedMode ? (
        <div
          className={styles.compactTabs}
          role="tablist"
          aria-label={t('Composer panes', 'Componistpanelen')}
        >
          {(['configure', 'preview', 'issues'] as const).map((pane) => (
            <button
              aria-selected={compactPane === pane}
              key={pane}
              onClick={() => setCompactPane(pane)}
              role="tab"
              type="button"
            >
              {pane === 'configure'
                ? t('configure', 'instellen')
                : pane === 'preview'
                  ? t('preview', 'voorbeeld')
                  : t('issues', 'problemen')}
              {pane === 'issues' && preview?.lintFindings.length
                ? ` (${preview.lintFindings.length})`
                : ''}
            </button>
          ))}
        </div>
      ) : null}

      {messages.length > 0 ? (
        <section
          className={styles.errorSummary}
          role="alert"
          aria-labelledby="composer-errors"
        >
          <h2 id="composer-errors">
            {t(
              'Composer needs attention',
              'De taakinstelling vereist aandacht',
            )}
          </h2>
          <ul>
            {(simpleMode && !advancedMode ? simpleMessages : messages).map(
              (message) => (
                <li key={message}>
                  <a href="#configuration-title">{message}</a>
                </li>
              ),
            )}
          </ul>
        </section>
      ) : null}

      {saveState === 'conflict' ? (
        <section className={styles.conflict} role="alert">
          <ShieldAlert aria-hidden="true" />
          <div>
            <h2>
              {t(
                'The server draft changed elsewhere',
                'Het serverconcept is elders gewijzigd',
              )}
            </h2>
            <p>
              {t(
                'Your local changes are preserved. Review before choosing the current server version or explicitly rebasing your local draft.',
                'Je lokale wijzigingen blijven bewaard. Controleer ze voordat je de serverversie kiest of je lokale concept er bewust op baseert.',
              )}
            </p>
            <div className={styles.actions}>
              <button onClick={loadServerDraft} type="button">
                {t('Load server draft', 'Serverconcept laden')}
              </button>
              <button onClick={rebaseLocalDraft} type="button">
                {t(
                  'Rebase local changes after review',
                  'Lokale wijzigingen na controle overnemen',
                )}
              </button>
            </div>
          </div>
        </section>
      ) : null}
      {saveState === 'session-expired' ? (
        <section className={styles.conflict} role="alert">
          <ShieldAlert aria-hidden="true" />
          <div>
            <h2>{t('Your session expired', 'Je sessie is verlopen')}</h2>
            <p>
              {t(
                'Local changes remain in this browser. Sign in again before leaving this page, then review and save them.',
                'Lokale wijzigingen blijven in deze browser. Meld je opnieuw aan voordat je deze pagina verlaat en controleer en bewaar ze daarna.',
              )}
            </p>
            <a
              href={`/login?returnTo=${encodeURIComponent(`/composer/${initialDraft.id}`)}`}
            >
              {t('Sign in again', 'Opnieuw aanmelden')}
            </a>
          </div>
        </section>
      ) : null}

      {simpleMode && !advancedMode ? (
        <section
          className={styles.simpleComposer}
          aria-label={
            locale === 'nl' ? simpleCopy.taskPreparation : 'Task preparation'
          }
        >
          <section
            className={styles.simpleConfiguration}
            aria-labelledby="simple-configuration-title"
          >
            <div className={styles.simpleHeading}>
              <div>
                <p className={styles.eyebrow}>{simpleCopy.onlyMissing}</p>
                <h2 id="simple-configuration-title">
                  {simpleCopy.taskDetails}
                </h2>
              </div>
              <button
                onClick={() => {
                  recordSimpleFlowMetric('advanced_opened', playbook.slug)
                  setAdvancedMode(true)
                }}
                type="button"
              >
                {simpleCopy.advanced}
              </button>
            </div>
            <dl className={styles.simpleChoices}>
              <div>
                <dt>{simpleCopy.project}</dt>
                <dd>{selectedRepository?.name ?? simpleCopy.noProject}</dd>
              </div>
              <div>
                <dt>{simpleCopy.task}</dt>
                <dd>{playbook.title}</dd>
              </div>
              {playbook.inputs
                .filter((definition) =>
                  hasUsableInputValue(request.inputs[definition.key]),
                )
                .map((definition) => {
                  const value = request.inputs[definition.key]!
                  const usesPlaybookDefault =
                    JSON.stringify(value) ===
                    JSON.stringify(definition.defaultValue)
                  return (
                    <div key={definition.key}>
                      <dt>{simpleInputCopy(definition, locale).label}</dt>
                      <dd>
                        {simpleReviewValue(value, locale)}
                        <small>
                          {usesPlaybookDefault
                            ? simpleCopy.playbookDefault
                            : simpleCopy.taskDetail}
                        </small>
                      </dd>
                    </div>
                  )
                })}
            </dl>
            <fieldset disabled={!canWrite}>
              <legend className="drb-visually-hidden">
                {simpleCopy.taskDetails}
              </legend>
              {simpleInputs.length ? (
                simpleInputs.map((definition) => (
                  <ComposerInputControl
                    definition={definition}
                    key={definition.key}
                    onChange={(value) =>
                      updateRequest((current) => ({
                        ...current,
                        inputs: { ...current.inputs, [definition.key]: value },
                      }))
                    }
                    simple
                    locale={locale}
                    value={request.inputs[definition.key]}
                  />
                ))
              ) : (
                <p className={styles.ready}>
                  <Check aria-hidden="true" /> {simpleCopy.noExtra}
                </p>
              )}
            </fieldset>
            {preview?.lintFindings.length ? (
              <section
                className={styles.simpleIssues}
                aria-labelledby="simple-issues-title"
              >
                <h3 id="simple-issues-title">{simpleCopy.stillNeeded}</h3>
                <ul>
                  {preview.lintFindings.map((finding, index) => (
                    <li
                      data-severity={finding.severity}
                      key={`${finding.ruleId}-${index}`}
                    >
                      {simpleInputMessage(
                        finding.message,
                        playbook.inputs,
                        locale,
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </section>

          <section
            className={styles.simplePreview}
            aria-labelledby="simple-preview-title"
          >
            <div className={styles.simpleHeading}>
              <div>
                <p className={styles.eyebrow}>{simpleCopy.prepared}</p>
                <h2 id="simple-preview-title">{simpleCopy.readyTask}</h2>
              </div>
              <span data-readiness={preview?.exportReadiness}>
                {preview?.exportReadiness === 'ready'
                  ? simpleCopy.ready
                  : preview?.exportReadiness === 'blocked'
                    ? simpleCopy.needsInformation
                    : simpleCopy.checking}
              </span>
            </div>
            <p className={styles.simpleExplanation}>{simpleCopy.explanation}</p>
            <ul className={styles.simpleIncluded}>
              <li>
                <Check aria-hidden="true" /> {simpleCopy.contextFrom}{' '}
                {selectedRepository?.name ?? simpleCopy.selectedProject}
              </li>
              <li>
                <Check aria-hidden="true" /> {simpleCopy.safeScope}
              </li>
              <li>
                <Check aria-hidden="true" /> {simpleCopy.verification}
              </li>
            </ul>
          </section>
        </section>
      ) : null}
      <section
        aria-label={t('Advanced task composer', 'Geavanceerde taakcomponist')}
        className={styles.threePane}
        hidden={simpleMode && !advancedMode}
      >
        <section
          className={styles.configuration}
          data-active={compactPane === 'configure'}
          aria-labelledby="configuration-title"
        >
          <h2 className="drb-visually-hidden" id="configuration-title">
            {t('Composer configuration', 'Taakconfiguratie')}
          </h2>
          <nav
            className={styles.stepNav}
            aria-label={t('Composer steps', 'Taakstappen')}
          >
            <ol>
              {composerSteps.map(([id, label], index) => (
                <li key={id}>
                  <button
                    aria-current={index === stepIndex ? 'step' : undefined}
                    onClick={() => setStepIndex(index)}
                    type="button"
                  >
                    <span>{index + 1}</span>{' '}
                    {nl
                      ? (
                          {
                            playbook: 'Taakpakket',
                            repository: 'Project',
                            inputs: 'Invoer',
                            scope: 'Bereik',
                            autonomy: 'Werkwijze',
                            validation: 'Controle',
                            review: 'Beoordelen',
                          } as const
                        )[id]
                      : label}
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          <div className={styles.stepPanel}>
            <p className={styles.stepCount}>
              {t('Step', 'Stap')} {stepIndex + 1} {t('of', 'van')}{' '}
              {composerSteps.length}
            </p>
            {currentStep[0] === 'playbook' ? (
              <fieldset disabled={!canWrite}>
                <legend>
                  {t('Immutable playbook', 'Onveranderlijk taakpakket')}
                </legend>
                <dl className={styles.facts}>
                  <div>
                    <dt>{t('Package', 'Pakket')}</dt>
                    <dd>
                      {playbook.slug}@{playbook.version}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Lifecycle', 'Levenscyclus')}</dt>
                    <dd>{presentCanonicalValue(playbook.lifecycle, locale)}</dd>
                  </div>
                  <div>
                    <dt>{t('Type', 'Type')}</dt>
                    <dd>{playbook.type}</dd>
                  </div>
                  <div>
                    <dt>Digest</dt>
                    <dd>
                      <code>{playbook.digest}</code>
                    </dd>
                  </div>
                </dl>
                <p>{playbook.summary}</p>
              </fieldset>
            ) : null}

            {currentStep[0] === 'repository' ? (
              <fieldset disabled={!canWrite}>
                <legend>{t('Repository profile', 'Projectprofiel')}</legend>
                <label htmlFor="composer-repository">
                  {t(
                    'Immutable profile revision',
                    'Onveranderlijke profielrevisie',
                  )}
                </label>
                <select
                  id="composer-repository"
                  onChange={(event) =>
                    updateRequest((current) => ({
                      ...current,
                      repositoryProfileRevisionId: event.target.value || null,
                    }))
                  }
                  value={request.repositoryProfileRevisionId ?? ''}
                >
                  <option value="">
                    {t('No repository profile', 'Geen projectprofiel')}
                  </option>
                  {request.repositoryProfileRevisionId &&
                  !selectedRepository ? (
                    <option value={request.repositoryProfileRevisionId}>
                      {t(
                        'Frozen profile revision · current details unavailable',
                        'Vastgezette profielrevisie · actuele details niet beschikbaar',
                      )}
                    </option>
                  ) : null}
                  {repositories.map((repository) => (
                    <option
                      key={repository.revisionId}
                      value={repository.revisionId}
                    >
                      {repository.name} · {t('revision', 'revisie')}{' '}
                      {repository.revision}
                      {repository.isCurrent
                        ? ''
                        : t(' · historical pinned', ' · historisch vastgezet')}
                    </option>
                  ))}
                </select>
                {selectedRepository ? (
                  <div className={styles.profileContext}>
                    <strong>{selectedRepository.name}</strong>
                    <span>sha256:{selectedRepository.digest}</span>
                    {!selectedRepository.isCurrent ? (
                      <p className={styles.notice} role="alert">
                        {t(
                          'The selected profile revision changed elsewhere. This draft remains pinned to the historical revision and will not silently switch to current.',
                          'De geselecteerde profielrevisie is elders gewijzigd. Dit concept blijft aan de historische revisie gekoppeld en schakelt niet stilzwijgend over.',
                        )}
                      </p>
                    ) : null}
                    <h3>{t('Protected paths', 'Beschermde paden')}</h3>
                    {selectedRepository.protectedPaths.length ? (
                      <ul>
                        {selectedRepository.protectedPaths.map((path) => (
                          <li key={path}>
                            <code>{path}</code>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>
                        {t(
                          'No protected paths declared.',
                          'Er zijn geen beschermde paden opgegeven.',
                        )}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className={styles.notice}>
                    {t(
                      'Profile-free composition never invents repository commands or paths.',
                      'Een taak zonder profiel verzint nooit projectcommando’s of paden.',
                    )}
                  </p>
                )}
              </fieldset>
            ) : null}

            {currentStep[0] === 'inputs' ? (
              <fieldset disabled={!canWrite}>
                <legend>{t('Task inputs', 'Taakinvoer')}</legend>
                {playbook.inputs.map((definition) => (
                  <ComposerInputControl
                    definition={definition}
                    key={definition.key}
                    locale={locale}
                    onChange={(value) =>
                      updateRequest((current) => ({
                        ...current,
                        inputs: {
                          ...current.inputs,
                          [definition.key]: value,
                        },
                      }))
                    }
                    value={request.inputs[definition.key]}
                  />
                ))}
              </fieldset>
            ) : null}

            {currentStep[0] === 'scope' ? (
              <fieldset disabled={!canWrite}>
                <legend>
                  {t('Scope and protected paths', 'Bereik en beschermde paden')}
                </legend>
                <div className={styles.inputGroup}>
                  <label htmlFor="composer-scope-change-types">
                    {t('Allowable change types', 'Toegestane wijzigingstypen')}
                  </label>
                  <textarea
                    id="composer-scope-change-types"
                    onChange={(event) =>
                      updateRequest((current) => ({
                        ...current,
                        scopeOverrides: {
                          ...current.scopeOverrides,
                          allowableChangeTypes: splitSlugs(event.target.value),
                        },
                      }))
                    }
                    placeholder={t(
                      'One lowercase slug per line',
                      'Eén kleine-letterlabel per regel',
                    )}
                    rows={4}
                    value={request.scopeOverrides.allowableChangeTypes.join(
                      '\n',
                    )}
                  />
                  <p>
                    {t(
                      'Invalid values are omitted; for example documentation.',
                      'Ongeldige waarden worden weggelaten; bijvoorbeeld documentation.',
                    )}
                  </p>
                </div>
                <div className={styles.inputGroup}>
                  <label htmlFor="composer-scope-included">
                    {t('Included paths', 'Inbegrepen paden')}
                  </label>
                  <textarea
                    id="composer-scope-included"
                    onChange={(event) =>
                      updateRequest((current) => ({
                        ...current,
                        scopeOverrides: {
                          ...current.scopeOverrides,
                          includedPaths: splitLines(event.target.value),
                        },
                      }))
                    }
                    placeholder={t(
                      'One relative path per line',
                      'Eén relatief pad per regel',
                    )}
                    rows={6}
                    value={request.scopeOverrides.includedPaths.join('\n')}
                  />
                </div>
                <div className={styles.inputGroup}>
                  <label htmlFor="composer-scope-excluded">
                    {t('Additional exclusions', 'Aanvullende uitsluitingen')}
                  </label>
                  <textarea
                    id="composer-scope-excluded"
                    onChange={(event) =>
                      updateRequest((current) => ({
                        ...current,
                        scopeOverrides: {
                          ...current.scopeOverrides,
                          excludedPaths: splitLines(event.target.value),
                        },
                      }))
                    }
                    rows={5}
                    value={request.scopeOverrides.excludedPaths.join('\n')}
                  />
                </div>
                <label className={styles.checkbox}>
                  <input
                    checked={request.scopeOverrides.repositoryWideRead}
                    onChange={(event) =>
                      updateRequest((current) => ({
                        ...current,
                        scopeOverrides: {
                          ...current.scopeOverrides,
                          repositoryWideRead: event.target.checked,
                        },
                      }))
                    }
                    type="checkbox"
                  />
                  {t(
                    'Permit repository-wide reading for bounded reconnaissance',
                    'Lezen van het hele project toestaan voor begrensde verkenning',
                  )}
                </label>
                {selectedRepository?.protectedPaths.length ? (
                  <p className={styles.notice}>
                    {t(
                      'Protected paths remain no-change constraints regardless of included scope.',
                      'Beschermde paden blijven altijd uitgesloten van wijzigingen, ongeacht het gekozen bereik.',
                    )}
                  </p>
                ) : null}
              </fieldset>
            ) : null}

            {currentStep[0] === 'autonomy' ? (
              <fieldset disabled={!canWrite}>
                <legend>
                  {t('Work mode and autonomy', 'Werkmodus en zelfstandigheid')}
                </legend>
                <div className={styles.inputGroup}>
                  <label htmlFor="composer-work-mode">
                    {t('Work mode', 'Werkmodus')}
                  </label>
                  <select
                    id="composer-work-mode"
                    onChange={(event) =>
                      updateRequest((current) => ({
                        ...current,
                        workMode: event.target.value,
                      }))
                    }
                    value={request.workMode}
                  >
                    {playbook.modes.map((mode) => (
                      <option key={mode} value={mode}>
                        {presentCanonicalValue(mode, locale)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className={styles.inputGroup}>
                  <label htmlFor="composer-autonomy">
                    {t('Autonomy level', 'Niveau van zelfstandigheid')}
                  </label>
                  <select
                    id="composer-autonomy"
                    onChange={(event) =>
                      updateRequest((current) => ({
                        ...current,
                        autonomyLevel: event.target.value,
                      }))
                    }
                    value={request.autonomyLevel}
                  >
                    {availableAutonomy.map((level) => (
                      <option key={level} value={level}>
                        {presentCanonicalValue(level, locale)}
                      </option>
                    ))}
                  </select>
                  <p>
                    {t('Allowed range', 'Toegestaan bereik')}:{' '}
                    {presentCanonicalValue(playbook.autonomyMin, locale)}{' '}
                    {t('through', 'tot en met')}{' '}
                    {presentCanonicalValue(playbook.autonomyMax, locale)}.
                  </p>
                </div>
              </fieldset>
            ) : null}

            {currentStep[0] === 'validation' ? (
              <fieldset disabled={!canWrite}>
                <legend>{t('Validation contract', 'Controlecontract')}</legend>
                <h3>
                  {t(
                    'Repository command roles',
                    'Rollen van projectcommando’s',
                  )}
                </h3>
                <ul>
                  {playbook.validationRoles.map((role) => (
                    <li key={role}>
                      <code>{role}</code>
                    </li>
                  ))}
                </ul>
                <h3>{t('Required checks', 'Verplichte controles')}</h3>
                <ul className={styles.checks}>
                  {playbook.validationChecks.map((check) => (
                    <li key={check.id}>
                      <strong>{check.description}</strong>
                      <span>
                        {check.blocking
                          ? t('Blocking', 'Blokkerend')
                          : t('Advisory', 'Adviserend')}{' '}
                        · {check.evidence}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className={styles.notice}>
                  {t(
                    'Commands are inert prompt context. DevRunbook does not execute them.',
                    'Commando’s zijn niet-uitvoerbare taakcontext. DevRunbook voert ze niet uit.',
                  )}
                </p>
              </fieldset>
            ) : null}

            {currentStep[0] === 'review' ? (
              <fieldset disabled={!canWrite}>
                <legend>
                  {t('Review deterministic task', 'Vaste taak beoordelen')}
                </legend>
                <dl className={styles.facts}>
                  <div>
                    <dt>{t('Repository', 'Project')}</dt>
                    <dd>
                      {selectedRepository?.name ??
                        t('Explicitly none', 'Uitdrukkelijk geen')}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Mode', 'Modus')}</dt>
                    <dd>{presentCanonicalValue(request.workMode, locale)}</dd>
                  </div>
                  <div>
                    <dt>{t('Autonomy', 'Zelfstandigheid')}</dt>
                    <dd>
                      {presentCanonicalValue(request.autonomyLevel, locale)}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Readiness', 'Gereedheid')}</dt>
                    <dd>
                      {preview?.exportReadiness
                        ? presentCanonicalValue(preview.exportReadiness, locale)
                        : t('Preview pending', 'Voorbeeld in behandeling')}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Render digest', 'Weergavedigest')}</dt>
                    <dd>
                      <code>
                        {preview?.renderDigest ??
                          t('Pending', 'In behandeling')}
                      </code>
                    </dd>
                  </div>
                </dl>
                {blockReasons.length ? (
                  <div className={styles.blockReasons}>
                    <strong>
                      {t('Generation blocked', 'Genereren geblokkeerd')}
                    </strong>
                    <ul>
                      {blockReasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className={styles.ready}>
                    <FileLock2 aria-hidden="true" />{' '}
                    {t(
                      'Ready to freeze an immutable generated task.',
                      'Klaar om een onveranderlijke taak vast te leggen.',
                    )}
                  </p>
                )}
              </fieldset>
            ) : null}
          </div>

          <div className={styles.stepActions}>
            <button
              disabled={stepIndex === 0}
              onClick={() => setStepIndex((value) => Math.max(0, value - 1))}
              type="button"
            >
              <ChevronLeft aria-hidden="true" /> {t('Previous', 'Vorige')}
            </button>
            <button
              disabled={stepIndex === composerSteps.length - 1}
              onClick={() =>
                setStepIndex((value) =>
                  Math.min(composerSteps.length - 1, value + 1),
                )
              }
              type="button"
            >
              {t('Next', 'Volgende')} <ChevronRight aria-hidden="true" />
            </button>
          </div>
        </section>

        <section
          className={styles.preview}
          data-active={compactPane === 'preview'}
          aria-labelledby="preview-title"
        >
          <div className={styles.paneHeader}>
            <div>
              <p className={styles.eyebrow}>
                {t('Deterministic output', 'Vaste uitvoer')}
              </p>
              <h2 id="preview-title">{t('Prompt preview', 'Taakvoorbeeld')}</h2>
            </div>
            {previewState === 'loading' ? (
              <LoaderCircle
                aria-label={t('Refreshing preview', 'Voorbeeld vernieuwen')}
                className={styles.spin}
              />
            ) : null}
          </div>
          {preview?.blocks.length ? (
            <nav
              className={styles.outline}
              aria-label={t(
                'Prompt block outline',
                'Overzicht van taakblokken',
              )}
            >
              <ol>
                {preview.blocks.map((block) => (
                  <li key={block.id}>
                    <a href={`#preview-${block.id}`}>{block.heading}</a>
                  </li>
                ))}
              </ol>
            </nav>
          ) : null}
          {preview ? (
            <div className={styles.promptBlocks}>
              {preview.blocks.map((block) => (
                <section id={`preview-${block.id}`} key={block.id}>
                  <h3>{block.heading}</h3>
                  <pre>{block.markdown}</pre>
                </section>
              ))}
            </div>
          ) : (
            <div className={styles.previewEmpty} role="status">
              <LoaderCircle
                aria-hidden="true"
                className={previewState === 'loading' ? styles.spin : undefined}
              />
              <p>
                {!canWrite
                  ? persistedRenderDigest
                    ? `${t('Stored deterministic digest', 'Opgeslagen vaste digest')}: ${persistedRenderDigest}`
                    : t(
                        'No deterministic preview digest has been stored for this draft.',
                        'Voor dit concept is nog geen vaste voorbeelddigest opgeslagen.',
                      )
                  : previewState === 'loading'
                    ? t('Resolving preview…', 'Voorbeeld samenstellen…')
                    : t(
                        'Preview is temporarily unavailable.',
                        'Het voorbeeld is tijdelijk niet beschikbaar.',
                      )}
              </p>
            </div>
          )}
        </section>

        <aside
          className={styles.inspector}
          data-active={compactPane === 'issues'}
          aria-labelledby="inspector-title"
        >
          <div className={styles.paneHeader}>
            <div>
              <p className={styles.eyebrow}>
                {t('Explainability', 'Uitlegbaarheid')}
              </p>
              <h2 id="inspector-title">
                {t('Issues and provenance', 'Problemen en herkomst')}
              </h2>
            </div>
            <span data-readiness={preview?.exportReadiness}>
              {presentCanonicalValue(
                preview?.exportReadiness ?? 'pending',
                locale,
              )}
            </span>
          </div>
          <section>
            <h3>{t('Compatibility', 'Compatibiliteit')}</h3>
            <p>
              {preview?.compatibility.status
                ? presentCanonicalValue(preview.compatibility.status, locale)
                : t('Checking…', 'Controleren…')}
            </p>
            {preview?.compatibility.findings?.length ? (
              <ul>
                {preview.compatibility.findings.map((finding, index) => (
                  <li key={`${finding.message ?? 'finding'}-${index}`}>
                    {finding.message ??
                      t(
                        'Compatibility requires attention.',
                        'De compatibiliteit vereist aandacht.',
                      )}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
          <section>
            <h3>{t('Lint findings', 'Lintbevindingen')}</h3>
            {preview?.lintFindings.length ? (
              <ul className={styles.findings}>
                {preview.lintFindings.map((item, index) => {
                  const target = inputControlId(item.controlPath)
                  return (
                    <li
                      data-severity={item.severity}
                      key={`${item.ruleId}-${item.controlPath ?? index}`}
                    >
                      <strong>
                        {item.ruleId} · {item.severity}
                      </strong>
                      <span>{item.message}</span>
                      {target ? (
                        <button
                          onClick={() => {
                            setCompactPane('configure')
                            document.getElementById(target)?.focus()
                          }}
                          type="button"
                        >
                          {t('Review control', 'Instelling beoordelen')}
                        </button>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p>{t('No lint findings.', 'Geen lintbevindingen.')}</p>
            )}
          </section>
          <section>
            <h3>{t('Block provenance', 'Herkomst per blok')}</h3>
            {preview?.provenance.length ? (
              <ul className={styles.provenance}>
                {preview.provenance.map((entry) => (
                  <li key={entry.blockId}>
                    <a href={`#preview-${entry.blockId}`}>{entry.blockId}</a>
                    <code>{JSON.stringify(entry.sources)}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {t(
                  'Provenance appears after preview.',
                  'De herkomst verschijnt nadat het voorbeeld is samengesteld.',
                )}
              </p>
            )}
          </section>
        </aside>
      </section>

      <footer className={styles.generateBar}>
        <div>
          <strong>
            {blockReasons.length
              ? simpleMode && !advancedMode
                ? simpleCopy.moreNeeded
                : t('Generation blocked', 'Genereren geblokkeerd')
              : simpleMode && !advancedMode
                ? simpleCopy.readyCreate
                : t(
                    'Immutable snapshot ready',
                    'Onveranderlijke momentopname gereed',
                  )}
          </strong>
          <span>
            {blockReasons[0] ??
              (simpleMode && !advancedMode
                ? simpleCopy.included
                : t(
                    'This freezes playbook, profile, inputs, policies, lint and exact prompt bytes.',
                    'Dit legt taakpakket, profiel, invoer, beleid, lint en de exacte taakbytes vast.',
                  ))}
          </span>
        </div>
        <button
          className={styles.primaryButton}
          disabled={blockReasons.length > 0 || generating}
          onClick={generate}
          type="button"
        >
          {generating ? (
            <LoaderCircle aria-hidden="true" className={styles.spin} />
          ) : (
            <FileLock2 aria-hidden="true" />
          )}
          {simpleMode && !advancedMode
            ? simpleCopy.create
            : t('Generate immutable task', 'Onveranderlijke taak genereren')}
        </button>
      </footer>
      <p className={styles.live} aria-live="polite">
        {saveLabel(saveState, locale)}. {t('Preview', 'Voorbeeld')}{' '}
        {previewState === 'loading'
          ? t('loading', 'wordt geladen')
          : previewState === 'ready'
            ? t('ready', 'gereed')
            : t('unavailable', 'niet beschikbaar')}
        .
      </p>
    </div>
  )
}
