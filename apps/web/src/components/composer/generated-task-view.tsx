'use client'

import {
  Copy,
  Download,
  FileCheck2,
  FileText,
  LoaderCircle,
  Package,
  ShieldCheck,
  WandSparkles,
} from 'lucide-react'
import Link from 'next/link'
import { useEffect, useState } from 'react'

import { errorMessages } from './composer-model'
import styles from './composer-workspace.module.css'
import {
  artifactLabel,
  formatArtifactSize,
  generatedArtifact,
  generatedTask,
  record,
  type CreatableArtifactType,
  type GeneratedTask,
} from './generated-task-view-model'

interface GeneratedTaskViewProps {
  readonly runId: string
  readonly canCreateArtifacts: boolean
  readonly locale: 'en' | 'nl'
}

export function GeneratedTaskView({
  runId,
  canCreateArtifacts,
  locale,
}: GeneratedTaskViewProps) {
  const nl = locale === 'nl'
  const [run, setRun] = useState<GeneratedTask | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>(
    'loading',
  )
  const [messages, setMessages] = useState<readonly string[]>([])
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>(
    'idle',
  )
  const [creatingType, setCreatingType] =
    useState<CreatableArtifactType | null>(null)
  const [artifactMessage, setArtifactMessage] = useState('')
  const [artifactFailed, setArtifactFailed] = useState(false)
  const [importState, setImportState] = useState<
    'idle' | 'verifying' | 'verified' | 'error'
  >('idle')
  const [importMessage, setImportMessage] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void fetch(`/api/v1/runs/${encodeURIComponent(runId)}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as unknown
        if (response.status === 401) {
          window.location.assign(
            `/login?returnTo=${encodeURIComponent(`/runs/${runId}`)}`,
          )
          return
        }
        if (response.status === 404) {
          setState('missing')
          return
        }
        const parsed = generatedTask(body)
        if (!response.ok || !parsed) {
          setMessages(errorMessages(body))
          setState('error')
          return
        }
        setRun(parsed)
        setState('ready')
      })
      .catch((error: Error) => {
        if (error.name !== 'AbortError') setState('error')
      })
    return () => controller.abort()
  }, [runId])

  async function copyPrompt(): Promise<void> {
    if (!run) return
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(run.renderedPrompt)
      } else {
        const previousFocus =
          document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null
        const copySource = document.createElement('textarea')
        copySource.value = run.renderedPrompt
        copySource.readOnly = true
        copySource.setAttribute('aria-hidden', 'true')
        copySource.style.position = 'fixed'
        copySource.style.opacity = '0'
        document.body.append(copySource)
        let copied = false
        try {
          copySource.select()
          copied = document.execCommand('copy')
        } finally {
          copySource.remove()
          previousFocus?.focus()
        }
        if (!copied) throw new Error('Clipboard fallback unavailable')
      }
      setCopyState('copied')
    } catch {
      setCopyState('error')
    }
  }

  async function createArtifact(type: CreatableArtifactType): Promise<void> {
    if (!run || !canCreateArtifacts || creatingType !== null) return
    setCreatingType(type)
    setArtifactMessage('')
    setArtifactFailed(false)
    try {
      const response = await fetch(
        `/api/v1/runs/${encodeURIComponent(run.id)}/artifacts`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': `run-${run.id}-artifact-${type}`,
          },
          body: JSON.stringify({ type }),
        },
      )
      const body = (await response.json().catch(() => null)) as unknown
      if (response.status === 401) {
        window.location.assign(
          `/login?returnTo=${encodeURIComponent(`/runs/${run.id}`)}`,
        )
        return
      }
      const parsed = generatedArtifact(record(body).artifact ?? body)
      if (!response.ok || !parsed) {
        const detail = errorMessages(body)
        setArtifactFailed(true)
        setArtifactMessage(
          detail[0] ??
            `${artifactLabel(type)} generation is temporarily unavailable.`,
        )
        return
      }
      setRun((current) =>
        current
          ? {
              ...current,
              artifacts: [
                parsed,
                ...current.artifacts.filter(
                  (artifact) => artifact.id !== parsed.id,
                ),
              ],
            }
          : current,
      )
      setArtifactMessage(
        `${artifactLabel(type)} is ready. Download it from artifact history.`,
      )
    } catch {
      setArtifactFailed(true)
      setArtifactMessage(
        `${artifactLabel(type)} generation is unavailable while the service is offline. Your immutable task is unchanged.`,
      )
    } finally {
      setCreatingType(null)
    }
  }

  async function verifyImportedRunPack(file: File): Promise<void> {
    if (!run || importState === 'verifying') return
    setImportState('verifying')
    setImportMessage('')
    if (file.size > 10 * 1024 * 1024) {
      setImportState('error')
      setImportMessage('Run Pack verification failed: the ZIP exceeds 10 MB.')
      return
    }
    try {
      const response = await fetch('/api/v1/run-pack-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/zip' },
        body: file,
      })
      const body = (await response.json().catch(() => null)) as unknown
      if (response.status === 401) {
        window.location.assign(
          `/login?returnTo=${encodeURIComponent(`/runs/${run.id}`)}`,
        )
        return
      }
      const result = record(body)
      if (
        !response.ok ||
        result.runId !== run.id ||
        result.renderDigest !== run.renderDigest ||
        typeof result.manifestDigest !== 'string' ||
        !/^[a-f0-9]{64}$/u.test(result.manifestDigest)
      ) {
        setImportState('error')
        setImportMessage(
          errorMessages(body)[0] ??
            'Run Pack verification failed. The archive was not accepted.',
        )
        return
      }
      setImportState('verified')
      setImportMessage(
        `Run Pack verified against this immutable task. Manifest sha256:${result.manifestDigest}.`,
      )
    } catch {
      setImportState('error')
      setImportMessage(
        'Run Pack verification is unavailable while the service is offline.',
      )
    }
  }

  if (state === 'loading') {
    return (
      <div className={styles.runPage} aria-busy="true">
        <section className={styles.runPanel} role="status">
          <LoaderCircle aria-hidden="true" className={styles.spin} />
          <h1>{nl ? 'Taak laden…' : 'Loading task…'}</h1>
        </section>
      </div>
    )
  }
  if (state !== 'ready' || !run) {
    return (
      <div className={styles.runPage}>
        <section className={styles.runPanel} role="alert">
          <h1>
            {state === 'missing'
              ? nl
                ? 'Taak niet gevonden.'
                : 'Task not found.'
              : nl
                ? 'De taak is tijdelijk niet beschikbaar.'
                : 'Task is temporarily unavailable.'}
          </h1>
          {messages.length ? (
            <ul>
              {messages.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          ) : null}
          <Link className="drb-link-button" href="/composer/new">
            {nl ? 'Terug naar Taken' : 'Return to Tasks'}
          </Link>
        </section>
      </div>
    )
  }

  return (
    <div className={styles.runPage}>
      <header className={styles.runHero}>
        <div>
          <p className={styles.eyebrow}>
            {nl
              ? 'Gegenereerde taak · onveranderlijk'
              : 'Generated task · immutable'}
          </p>
          <h1>{run.playbookSlug}</h1>
          <p>
            {nl ? 'Gegenereerd op' : 'Generated at'}{' '}
            <time dateTime={run.generatedAt}>
              {new Intl.DateTimeFormat(locale, {
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(new Date(run.generatedAt))}
            </time>
            .{' '}
            {nl
              ? 'Dit is het bewaarde resultaat van de taak.'
              : 'This is the saved task result.'}
          </p>
        </div>
        <span className={styles.runBadge}>
          <FileCheck2 aria-hidden="true" /> {nl ? 'Alleen-lezen' : 'Read-only'}
        </span>
      </header>

      <details className={styles.runTechnicalDetails}>
        <summary>
          {nl ? 'Technisch bewijs tonen' : 'Show technical evidence'}
        </summary>
        <dl className={styles.runFacts}>
          <div>
            <dt>Playbook</dt>
            <dd>
              {run.playbookSlug}@{run.playbookVersion}
            </dd>
          </div>
          <div>
            <dt>Work mode</dt>
            <dd>{run.workMode}</dd>
          </div>
          <div>
            <dt>Autonomy</dt>
            <dd>{run.autonomyLevel}</dd>
          </div>
          <div>
            <dt>Repository</dt>
            <dd>{run.repositoryName ?? 'No profile'}</dd>
          </div>
          <div>
            <dt>Profile revision</dt>
            <dd>{run.repositoryProfileRevision ?? 'None'}</dd>
          </div>
          <div>
            <dt>Render digest</dt>
            <dd>
              <code>sha256:{run.renderDigest}</code>
            </dd>
          </div>
          <div>
            <dt>Playbook digest</dt>
            <dd>
              <code>sha256:{run.playbookDigest}</code>
            </dd>
          </div>
          <div>
            <dt>Profile digest</dt>
            <dd>
              <code>
                {run.repositoryProfileDigest
                  ? `sha256:${run.repositoryProfileDigest}`
                  : 'None'}
              </code>
            </dd>
          </div>
          <div>
            <dt>Artifacts</dt>
            <dd>{run.artifacts.length} generated</dd>
          </div>
        </dl>
      </details>

      <section className={`${styles.runPanel} ${styles.exportPanel}`}>
        <div className={styles.exportHeading}>
          <div>
            <p className={styles.eyebrow}>
              {nl ? 'Taakresultaat' : 'Task result'}
            </p>
            <h2>{nl ? 'Kopiëren of downloaden' : 'Copy or download'}</h2>
            <p>
              {nl
                ? 'Downloads worden uit dit bewaarde resultaat gemaakt en wijzigen nooit projectbestanden.'
                : 'Downloads are created from this saved result and never change project files.'}
            </p>
          </div>
          <button
            className={styles.exportAction}
            type="button"
            onClick={() => void copyPrompt()}
          >
            <Copy aria-hidden="true" />
            {copyState === 'copied'
              ? nl
                ? 'Taak gekopieerd'
                : 'Task copied'
              : nl
                ? 'Taak kopiëren'
                : 'Copy task'}
          </button>
        </div>

        <div className={styles.exportActions} aria-label="Artifact exports">
          <button
            className={styles.exportAction}
            type="button"
            disabled={!canCreateArtifacts || creatingType !== null}
            onClick={() => void createArtifact('markdown')}
          >
            {creatingType === 'markdown' ? (
              <LoaderCircle aria-hidden="true" className={styles.spin} />
            ) : (
              <FileText aria-hidden="true" />
            )}
            {creatingType === 'markdown'
              ? 'Generating Markdown…'
              : 'Generate Markdown'}
          </button>
          <button
            className={styles.exportAction}
            type="button"
            disabled={!canCreateArtifacts || creatingType !== null}
            onClick={() => void createArtifact('run_pack_zip')}
          >
            {creatingType === 'run_pack_zip' ? (
              <LoaderCircle aria-hidden="true" className={styles.spin} />
            ) : (
              <Package aria-hidden="true" />
            )}
            {creatingType === 'run_pack_zip'
              ? 'Generating Run Pack…'
              : 'Generate Run Pack ZIP'}
          </button>
          <button
            className={styles.exportAction}
            type="button"
            disabled={
              !canCreateArtifacts ||
              !run.repositoryProfileDigest ||
              creatingType !== null
            }
            aria-describedby="agents-export-rationale"
            onClick={() => void createArtifact('agents_suggestion')}
          >
            {creatingType === 'agents_suggestion' ? (
              <LoaderCircle aria-hidden="true" className={styles.spin} />
            ) : (
              <WandSparkles aria-hidden="true" />
            )}
            {creatingType === 'agents_suggestion'
              ? 'Generating recommendation…'
              : 'Generate AGENTS.md recommendation'}
          </button>
        </div>
        <p id="agents-export-rationale" className={styles.exportRationale}>
          {!canCreateArtifacts
            ? 'Viewer access can copy the prompt and download existing artifacts, but cannot generate new artifacts.'
            : run.repositoryProfileDigest
              ? 'The recommendation is review-only and uses frozen repository rules, protected paths and commands. It never overwrites AGENTS.md.'
              : 'AGENTS.md recommendation unavailable: this task has no frozen repository profile.'}
        </p>
        <div className={styles.importControl}>
          <div>
            <h3>Verify a Run Pack</h3>
            <p>
              Re-import a downloaded ZIP to verify its file inventory, hashes,
              manifest digest and historical task identity without extracting
              it.
            </p>
          </div>
          <label className={styles.exportAction}>
            {importState === 'verifying' ? (
              <LoaderCircle aria-hidden="true" className={styles.spin} />
            ) : (
              <ShieldCheck aria-hidden="true" />
            )}
            {importState === 'verifying'
              ? 'Verifying Run Pack…'
              : 'Choose Run Pack ZIP'}
            <input
              className={styles.visuallyHidden}
              type="file"
              accept=".zip,application/zip"
              disabled={importState === 'verifying'}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                if (file) void verifyImportedRunPack(file)
              }}
            />
          </label>
        </div>
        <p
          className={styles.exportFeedback}
          role={importState === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          {importMessage}
        </p>
        <p
          className={styles.exportFeedback}
          role={copyState === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          {copyState === 'copied'
            ? 'The exact stored prompt bytes were copied to the clipboard.'
            : copyState === 'error'
              ? 'Clipboard access is unavailable. Select the stored prompt text to copy it manually.'
              : ''}
        </p>
        <p
          className={styles.exportFeedback}
          role={artifactFailed ? 'alert' : 'status'}
          aria-live="polite"
        >
          {artifactMessage}
        </p>

        <div className={styles.artifactHistory}>
          <h3>Artifact history</h3>
          {run.artifacts.length ? (
            <ul>
              {run.artifacts.map((artifact) => (
                <li key={artifact.id}>
                  <div>
                    <strong>{artifactLabel(artifact.type)}</strong>
                    <span>
                      {artifact.filename} ·{' '}
                      {formatArtifactSize(artifact.sizeBytes)}
                    </span>
                    <code>sha256:{artifact.sha256}</code>
                    <span>
                      Created{' '}
                      <time dateTime={artifact.createdAt}>
                        {artifact.createdAt}
                      </time>
                      {artifact.expiresAt ? (
                        <>
                          {' '}
                          · expires{' '}
                          <time dateTime={artifact.expiresAt}>
                            {artifact.expiresAt}
                          </time>
                        </>
                      ) : (
                        ' · retained'
                      )}
                    </span>
                  </div>
                  <a
                    className={styles.downloadAction}
                    href={`/api/v1/artifacts/${encodeURIComponent(artifact.id)}/download`}
                    download={artifact.filename}
                  >
                    <Download aria-hidden="true" /> Download
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.emptyArtifacts}>
              No downloadable artifacts have been generated for this task.
            </p>
          )}
        </div>
      </section>

      <details className={styles.runTechnicalDetails}>
        <summary>
          {nl ? 'Prompt en herkomst tonen' : 'Show prompt and provenance'}
        </summary>
        <div className={styles.runGrid}>
          <section className={`${styles.runPanel} ${styles.runPromptPanel}`}>
            <p className={styles.eyebrow}>Exact stored bytes</p>
            <h2>Rendered prompt</h2>
            <pre className={styles.runPrompt}>{run.renderedPrompt}</pre>
          </section>
          <aside className={styles.runPanel}>
            <ShieldCheck aria-hidden="true" />
            <h2>Lint findings</h2>
            {run.lintFindings.length ? (
              <ul className={styles.findings}>
                {run.lintFindings.map((item, index) => (
                  <li
                    data-severity={item.severity}
                    key={`${item.ruleId}-${index}`}
                  >
                    <strong>
                      {item.ruleId} · {item.severity}
                    </strong>
                    <span>{item.message}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No lint findings were frozen.</p>
            )}
            <h2>Provenance</h2>
            <pre className={styles.runPrompt}>
              {JSON.stringify(run.provenance, null, 2)}
            </pre>
            <h2>Frozen snapshots</h2>
            <pre className={styles.runPrompt}>
              {JSON.stringify(run.snapshots, null, 2)}
            </pre>
          </aside>
        </div>
      </details>
    </div>
  )
}
