'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'

import type {
  PromptLabEditorModel,
  PromptLabFileView,
} from './prompt-lab-model'
import {
  privatePlaybookExportHref,
  validationIssueHref,
} from './prompt-lab-model'
import styles from './prompt-lab.module.css'

const byteCountFormatter = new Intl.NumberFormat('en-US')

function formatByteCount(value: number) {
  return byteCountFormatter.format(value)
}

function FileTree({ files }: { readonly files: readonly PromptLabFileView[] }) {
  return (
    <ul className={styles.fileTree} aria-label="Package file tree">
      {files.map((file) => (
        <li key={file.path}>
          <span aria-hidden="true">{file.text === null ? '◇' : '▱'}</span>
          <div>
            <code>{file.path}</code>
            <small>
              {file.role} · {formatByteCount(file.sizeBytes)} bytes
            </small>
          </div>
        </li>
      ))}
    </ul>
  )
}

function EvidenceFile({ file }: { readonly file: PromptLabFileView }) {
  return (
    <details className={styles.evidenceFile}>
      <summary>{file.path}</summary>
      <p>
        {file.role} · {file.mediaType} · {formatByteCount(file.sizeBytes)} bytes
      </p>
      {file.text === null ? (
        <p>Binary content is included in the inventory and is not rendered.</p>
      ) : (
        <pre>{file.text}</pre>
      )}
    </details>
  )
}

export function PromptLabEditor({
  model,
  canWrite,
}: {
  readonly model: PromptLabEditorModel
  readonly canWrite: boolean
}) {
  const router = useRouter()
  const [savedManifest, setSavedManifest] = useState(model.manifest?.text ?? '')
  const [savedTemplate, setSavedTemplate] = useState(model.template?.text ?? '')
  const [manifest, setManifest] = useState(savedManifest)
  const [template, setTemplate] = useState(savedTemplate)
  const [etag, setEtag] = useState(model.etag)
  const [reviewNote, setReviewNote] = useState('')
  const [limitationsDocumented, setLimitationsDocumented] = useState(false)
  const [noSafetyRegression, setNoSafetyRegression] = useState(false)
  const [reviewState, setReviewState] = useState<
    | { readonly kind: 'idle' | 'pending' | 'recorded' }
    | { readonly kind: 'error'; readonly message: string }
  >({ kind: 'idle' })
  const [publishState, setPublishState] = useState<
    | { readonly kind: 'idle' | 'pending' }
    | { readonly kind: 'error'; readonly message: string }
  >({ kind: 'idle' })
  const [nextSemanticVersion, setNextSemanticVersion] = useState(() => {
    const match = /^(\d+)\.(\d+)\.(\d+)/u.exec(model.draft.semanticVersion)
    return match
      ? `${match[1]}.${Number(match[2]) + 1}.0`
      : model.draft.semanticVersion
  })
  const [versionState, setVersionState] = useState<
    | { readonly kind: 'idle' | 'pending' }
    | { readonly kind: 'error'; readonly message: string }
  >({ kind: 'idle' })
  const [saveState, setSaveState] = useState<
    | { readonly kind: 'idle' | 'pending' | 'saved' }
    | {
        readonly kind: 'error'
        readonly message: string
        readonly issues: readonly {
          readonly path: string
          readonly message: string
          readonly remediation?: string
        }[]
      }
  >({ kind: 'idle' })
  const dirty = manifest !== savedManifest || template !== savedTemplate
  const preview = useMemo(() => template, [template])
  const isPublished = model.draft.publishedAt !== null
  const editorsDisabled = !canWrite || isPublished

  async function save() {
    if (!dirty || editorsDisabled || saveState.kind === 'pending') return
    setSaveState({ kind: 'pending' })
    const files = model.files.map((file) => {
      const content =
        file.path === model.manifest?.path
          ? manifest
          : file.path === model.template?.path
            ? template
            : file.content
      const encoding =
        file.path === model.manifest?.path || file.path === model.template?.path
          ? ('utf8' as const)
          : file.encoding
      return {
        path: file.path,
        role: file.role,
        encoding,
        content,
      }
    })
    try {
      const response = await fetch(
        `/api/v1/private-playbooks/${encodeURIComponent(model.draft.versionId)}`,
        {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            'if-match': etag,
          },
          body: JSON.stringify({ files }),
        },
      )
      const body = (await response.json()) as {
        readonly error?: {
          readonly code?: string
          readonly message?: string
          readonly details?: readonly {
            readonly path?: string
            readonly message?: string
            readonly remediation?: string
          }[]
        }
      }
      if (!response.ok) {
        const conflict = response.status === 409 || response.status === 412
        const saveError = new Error(
          conflict
            ? 'This draft changed elsewhere. Reload before applying your local changes.'
            : (body.error?.message ?? 'The draft could not be saved.'),
        ) as Error & {
          issues?: readonly {
            readonly path: string
            readonly message: string
            readonly remediation?: string
          }[]
        }
        saveError.issues = (body.error?.details ?? []).flatMap((issue) =>
          typeof issue.path === 'string' && typeof issue.message === 'string'
            ? [
                {
                  path: issue.path,
                  message: issue.message,
                  ...(typeof issue.remediation === 'string'
                    ? { remediation: issue.remediation }
                    : {}),
                },
              ]
            : [],
        )
        throw saveError
      }
      const nextEtag = response.headers.get('etag')
      if (nextEtag) setEtag(nextEtag)
      setSavedManifest(manifest)
      setSavedTemplate(template)
      setSaveState({ kind: 'saved' })
      setReviewState({ kind: 'idle' })
      router.refresh()
    } catch (error) {
      setSaveState({
        kind: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'The draft could not be saved.',
        issues:
          error instanceof Error &&
          'issues' in error &&
          Array.isArray(error.issues)
            ? error.issues
            : [],
      })
    }
  }

  async function recordReview() {
    if (
      dirty ||
      editorsDisabled ||
      reviewState.kind === 'pending' ||
      !limitationsDocumented ||
      !noSafetyRegression ||
      reviewNote.trim().length === 0
    )
      return
    setReviewState({ kind: 'pending' })
    try {
      const response = await fetch(
        `/api/v1/private-playbooks/${encodeURIComponent(model.draft.versionId)}/review`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'if-match': etag,
          },
          body: JSON.stringify({
            limitationsDocumented,
            unresolvedSafetyRegression: false,
            note: reviewNote,
          }),
        },
      )
      const body = (await response.json()) as {
        readonly lint?: { readonly exportReadiness?: string }
        readonly error?: { readonly message?: string }
      }
      if (!response.ok)
        throw new Error(body.error?.message ?? 'Review could not be recorded.')
      if (body.lint?.exportReadiness === 'blocked')
        throw new Error('Resolve blocking lint findings before publication.')
      setReviewState({ kind: 'recorded' })
    } catch (error) {
      setReviewState({
        kind: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Review could not be recorded.',
      })
    }
  }

  async function publishReviewedVersion() {
    if (
      dirty ||
      !model.canPublish ||
      reviewState.kind !== 'recorded' ||
      publishState.kind === 'pending'
    )
      return
    setPublishState({ kind: 'pending' })
    try {
      const response = await fetch(
        `/api/v1/playbooks/${encodeURIComponent(model.draft.playbookId)}/versions/${encodeURIComponent(model.draft.semanticVersion)}/publish`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'if-match': etag,
          },
          body: JSON.stringify({ lifecycle: 'reviewed' }),
        },
      )
      const body = (await response.json()) as {
        readonly error?: { readonly message?: string }
      }
      if (!response.ok)
        throw new Error(body.error?.message ?? 'Publication was rejected.')
      router.refresh()
    } catch (error) {
      setPublishState({
        kind: 'error',
        message:
          error instanceof Error ? error.message : 'Publication was rejected.',
      })
    }
  }

  async function createNextVersion() {
    if (!isPublished || !canWrite || versionState.kind === 'pending') return
    setVersionState({ kind: 'pending' })
    try {
      const response = await fetch(
        `/api/v1/private-playbooks/${encodeURIComponent(model.draft.versionId)}/versions`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ semanticVersion: nextSemanticVersion }),
        },
      )
      const body = (await response.json()) as {
        readonly versionId?: string
        readonly error?: { readonly message?: string }
      }
      if (!response.ok || !body.versionId)
        throw new Error(
          body.error?.message ?? 'The next version could not be created.',
        )
      router.push(`/prompt-lab/${encodeURIComponent(body.versionId)}`)
    } catch (error) {
      setVersionState({
        kind: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'The next version could not be created.',
      })
    }
  }

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty) return
      event.preventDefault()
      event.returnValue = ''
    }
    const shortcut = (event: KeyboardEvent) => {
      if (!dirty || !(event.ctrlKey || event.metaKey) || event.key !== 's')
        return
      event.preventDefault()
      void save()
    }
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('keydown', shortcut)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('keydown', shortcut)
    }
  })

  return (
    <div className={styles.editorPage}>
      <nav className={styles.breadcrumbs} aria-label="Breadcrumb">
        <Link href="/prompt-lab">Prompt Lab</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{model.draft.slug}</span>
      </nav>

      <header className={styles.editorHero}>
        <div>
          <div className={styles.badges}>
            <span
              data-tone={
                model.draft.lifecycle === 'draft' ? 'warning' : 'positive'
              }
            >
              {model.draft.lifecycle}
            </span>
            <span>v{model.draft.semanticVersion}</span>
            {dirty ? <span data-tone="warning">Local changes</span> : null}
          </div>
          <p className={styles.eyebrow}>{model.draft.category}</p>
          <h1>{model.draft.title}</h1>
          <p>{model.draft.summary}</p>
        </div>
        <div className={styles.heroActions}>
          <a
            className={styles.secondaryAction}
            href={privatePlaybookExportHref(model.draft.versionId)}
            download
          >
            Export package ZIP
          </a>
          <span className={styles.revision}>
            Draft r{model.draft.draftRevision}
          </span>
        </div>
      </header>

      {dirty || saveState.kind === 'error' || saveState.kind === 'saved' ? (
        <section className={styles.localNotice} role="status">
          <strong>
            {saveState.kind === 'error'
              ? 'Draft not saved.'
              : saveState.kind === 'saved' && !dirty
                ? 'Draft saved and revalidated.'
                : 'Local draft changes are not saved.'}
          </strong>
          <p>
            {saveState.kind === 'error'
              ? saveState.message
              : dirty
                ? 'Saving atomically replaces and revalidates the complete package inventory.'
                : 'The persisted draft revision and digest have been refreshed.'}
          </p>
          {saveState.kind === 'error' && saveState.issues.length > 0 ? (
            <ul aria-label="Validation issues">
              {saveState.issues.map((issue, index) => (
                <li key={`${issue.path}:${index}`}>
                  <a
                    href={validationIssueHref(
                      issue.path,
                      model.template?.path ?? null,
                    )}
                  >
                    <code>{issue.path}</code>
                  </a>{' '}
                  — {issue.message}
                  {issue.remediation ? ` ${issue.remediation}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
          {dirty ? (
            <>
              <button
                type="button"
                onClick={() => void save()}
                disabled={saveState.kind === 'pending'}
              >
                {saveState.kind === 'pending' ? 'Validating…' : 'Save draft'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setManifest(savedManifest)
                  setTemplate(savedTemplate)
                  setSaveState({ kind: 'idle' })
                }}
              >
                Reset local changes
              </button>
            </>
          ) : null}
        </section>
      ) : null}

      <div className={styles.workbench}>
        <aside
          className={styles.treePanel}
          aria-labelledby="package-files-title"
        >
          <div className={styles.panelHeading}>
            <div>
              <p className={styles.eyebrow}>Inventory</p>
              <h2 id="package-files-title">Package files</h2>
            </div>
            <span>{model.files.length}</span>
          </div>
          <FileTree files={model.files} />
          <dl className={styles.packageMeta}>
            <div>
              <dt>Package API</dt>
              <dd>{model.draft.packageApiVersion}</dd>
            </div>
            <div>
              <dt>Risk tier</dt>
              <dd>{model.draft.riskTier}</dd>
            </div>
            <div>
              <dt>Draft digest</dt>
              <dd>
                <code>{model.draft.draftDigest}</code>
              </dd>
            </div>
          </dl>
        </aside>

        <section
          className={styles.editorPanel}
          aria-labelledby="package-editor-title"
        >
          <div className={styles.panelHeading}>
            <div>
              <p className={styles.eyebrow}>Package editor</p>
              <h2 id="package-editor-title">Manifest and prompt</h2>
            </div>
            {editorsDisabled ? (
              <span>Read-only</span>
            ) : (
              <span>Local editing</span>
            )}
          </div>
          <label className={styles.editorControl}>
            <span>{model.manifest?.path ?? 'playbook.yaml missing'}</span>
            <textarea
              id="manifest-editor"
              rows={18}
              value={manifest}
              onChange={(event) => setManifest(event.currentTarget.value)}
              readOnly={editorsDisabled || model.manifest === null}
              spellCheck={false}
            />
          </label>
          <label className={styles.editorControl}>
            <span>{model.template?.path ?? 'Template file missing'}</span>
            <textarea
              id="template-editor"
              rows={22}
              value={template}
              onChange={(event) => setTemplate(event.currentTarget.value)}
              readOnly={editorsDisabled || model.template === null}
              spellCheck={false}
            />
          </label>
        </section>

        <aside className={styles.inspector} aria-labelledby="problems-title">
          <section>
            <p className={styles.eyebrow}>Validation</p>
            <h2 id="problems-title">Schema &amp; semantic problems</h2>
            <div className={styles.successState} role="status">
              <strong>Import validation passed</strong>
              <p>
                The persisted archive passed package schema, declared-file and
                semantic checks when it was imported.
              </p>
            </div>
            {dirty ? (
              <div className={styles.warningState} role="status">
                <strong>Local content is unvalidated</strong>
                <p>
                  Save the complete package to run authoritative validation.
                </p>
              </div>
            ) : null}
          </section>
          <section>
            <p className={styles.eyebrow}>Provenance</p>
            <h2>Immutable identity</h2>
            <dl className={styles.packageMeta}>
              <div>
                <dt>Logical ID</dt>
                <dd>{model.draft.logicalId}</dd>
              </div>
              <div>
                <dt>ETag</dt>
                <dd>
                  <code>{etag}</code>
                </dd>
              </div>
              <div>
                <dt>Version ID</dt>
                <dd>
                  <code>{model.draft.versionId}</code>
                </dd>
              </div>
            </dl>
          </section>
        </aside>
      </div>

      <section className={styles.previewPanel} aria-labelledby="preview-title">
        <div className={styles.panelHeading}>
          <div>
            <p className={styles.eyebrow}>Template source preview</p>
            <h2 id="preview-title">Prompt preview</h2>
          </div>
          <span>
            {dirty ? 'Unvalidated local bytes' : 'Persisted package bytes'}
          </span>
        </div>
        <pre>{preview || 'No template text is available.'}</pre>
      </section>

      <div className={styles.reviewGrid}>
        <section
          className={styles.reviewPanel}
          aria-labelledby="examples-title"
        >
          <p className={styles.eyebrow}>Cases</p>
          <h2 id="examples-title">Example cases</h2>
          {model.examples.length > 0 ? (
            <>
              {model.examples.map((file) => (
                <EvidenceFile file={file} key={file.path} />
              ))}
              {model.exampleRenders.map((render) =>
                render.status === 'reproduced' ? (
                  <details key={`render:${render.path}`} open>
                    <summary>{render.path}: reproduced prompt</summary>
                    <dl className={styles.packageMeta}>
                      <div>
                        <dt>Production render digest</dt>
                        <dd>
                          <code>{render.renderDigest}</code>
                        </dd>
                      </div>
                      <div>
                        <dt>Repeated render</dt>
                        <dd>
                          {render.byteIdenticalRepeat
                            ? 'Byte-identical'
                            : 'Mismatch'}
                        </dd>
                      </div>
                    </dl>
                    <pre>{render.renderedPrompt}</pre>
                  </details>
                ) : (
                  <div
                    className={styles.warningState}
                    role="status"
                    key={`render:${render.path}`}
                  >
                    <strong>{render.path}: reproduction unavailable</strong>
                    <p>{render.message}</p>
                  </div>
                ),
              )}
            </>
          ) : (
            <p className={styles.emptyCopy}>
              No example files are declared in this package.
            </p>
          )}
        </section>

        <section
          className={styles.reviewPanel}
          aria-labelledby="evaluation-title"
        >
          <p className={styles.eyebrow}>Evidence</p>
          <h2 id="evaluation-title">Evaluation results</h2>
          {model.qualityEvidence.evaluationResults.length > 0 ? (
            <>
              {model.qualityEvidence.evaluationResults.map((result) => (
                <details key={`${result.caseId}:${result.caseVersion}`} open>
                  <summary>
                    {result.caseId} v{result.caseVersion}: {result.status}
                  </summary>
                  <dl className={styles.packageMeta}>
                    <div>
                      <dt>Fixture</dt>
                      <dd>
                        {result.fixture.id} v{result.fixture.version}
                      </dd>
                    </div>
                    <div>
                      <dt>Target digest</dt>
                      <dd>
                        <code>{result.target.digest}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>Rendered prompt digest</dt>
                      <dd>
                        <code>{result.renderedPromptDigest}</code>
                      </dd>
                    </div>
                  </dl>
                  <ul>
                    {result.checks.map((check) => (
                      <li key={`${check.kind}:${check.path}`}>
                        {check.passed ? 'Pass' : 'Fail'} — {check.rationale}
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </>
          ) : (
            <div className={styles.unavailableState} role="status">
              <strong>No persisted evaluation result exists</strong>
              <p>
                Declared evaluation files remain visible below, but they do not
                count as lifecycle evidence until an exact target and fixture
                result is persisted.
              </p>
            </div>
          )}
          {model.evaluations.map((file) => (
            <EvidenceFile file={file} key={file.path} />
          ))}
        </section>

        <section className={styles.reviewPanel} aria-labelledby="diff-title">
          <p className={styles.eyebrow}>Version review</p>
          <h2 id="diff-title">Version diff</h2>
          {model.comparison ? (
            <>
              <p>
                Comparing v{model.comparison.semanticVersion} with v
                {model.draft.semanticVersion}.
              </p>
              {model.comparison.changes.map((change) => (
                <details key={change.area} open={change.changed}>
                  <summary>
                    {change.area}: {change.changed ? 'changed' : 'unchanged'}
                  </summary>
                  {change.changed ? (
                    <div>
                      <p>Previous</p>
                      <pre>{change.before}</pre>
                      <p>Current</p>
                      <pre>{change.after}</pre>
                    </div>
                  ) : null}
                </details>
              ))}
            </>
          ) : (
            <div className={styles.unavailableState} role="status">
              <strong>No comparison version exists</strong>
              <p>
                Create another persisted version to compare scope, guardrail and
                validation contracts.
              </p>
            </div>
          )}
        </section>

        <section className={styles.reviewPanel} aria-labelledby="publish-title">
          <p className={styles.eyebrow}>Governance</p>
          <h2 id="publish-title">Changelog &amp; publish</h2>
          {isPublished ? (
            <div className={styles.editorControl}>
              <p>
                This published version is immutable. Create a new draft to make
                further changes while preserving its complete package history.
              </p>
              <label>
                <span>Next Semantic Version</span>
                <input
                  value={nextSemanticVersion}
                  onChange={(event) =>
                    setNextSemanticVersion(event.currentTarget.value)
                  }
                  disabled={!canWrite || versionState.kind === 'pending'}
                  inputMode="text"
                  autoComplete="off"
                />
              </label>
              <button
                className={styles.primaryAction}
                type="button"
                onClick={() => void createNextVersion()}
                disabled={
                  !canWrite ||
                  nextSemanticVersion.trim().length === 0 ||
                  versionState.kind === 'pending'
                }
              >
                {versionState.kind === 'pending'
                  ? 'Creating version…'
                  : 'Create next draft version'}
              </button>
              {versionState.kind === 'error' ? (
                <p className={styles.warningState} role="alert">
                  {versionState.message}
                </p>
              ) : null}
            </div>
          ) : null}
          {model.changelog ? <EvidenceFile file={model.changelog} /> : null}
          {model.publishBlockers.length > 0 ? (
            <div className={styles.warningState} role="status">
              <strong>Publication is blocked</strong>
              <ul>
                {model.publishBlockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className={styles.successState} role="status">
              <strong>Package prerequisites are present</strong>
              <p>
                Record an exact-digest editorial review below. Publication will
                then recheck that evidence atomically.
              </p>
            </div>
          )}
          {!isPublished ? (
            <div className={styles.editorControl}>
              <label>
                <span>Editorial review note</span>
                <textarea
                  rows={4}
                  value={reviewNote}
                  onChange={(event) => setReviewNote(event.currentTarget.value)}
                  disabled={!canWrite || dirty}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={limitationsDocumented}
                  onChange={(event) =>
                    setLimitationsDocumented(event.currentTarget.checked)
                  }
                  disabled={!canWrite || dirty}
                />{' '}
                Known limitations are documented.
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={noSafetyRegression}
                  onChange={(event) =>
                    setNoSafetyRegression(event.currentTarget.checked)
                  }
                  disabled={!canWrite || dirty}
                />{' '}
                No unresolved safety regression remains.
              </label>
              <button
                className={styles.secondaryAction}
                type="button"
                onClick={() => void recordReview()}
                disabled={
                  !canWrite ||
                  dirty ||
                  !limitationsDocumented ||
                  !noSafetyRegression ||
                  reviewNote.trim().length === 0 ||
                  reviewState.kind === 'pending'
                }
              >
                {reviewState.kind === 'pending'
                  ? 'Running lint…'
                  : 'Record review evidence'}
              </button>
            </div>
          ) : null}
          {reviewState.kind === 'recorded' ? (
            <p className={styles.successState} role="status">
              Review recorded for the current digest.
            </p>
          ) : reviewState.kind === 'error' ? (
            <p className={styles.warningState} role="alert">
              {reviewState.message}
            </p>
          ) : null}
          {publishState.kind === 'error' ? (
            <p className={styles.warningState} role="alert">
              {publishState.message}
            </p>
          ) : null}
          {!isPublished ? (
            <button
              className={styles.primaryAction}
              type="button"
              onClick={() => void publishReviewedVersion()}
              disabled={
                !canWrite ||
                dirty ||
                !model.canPublish ||
                reviewState.kind !== 'recorded' ||
                publishState.kind === 'pending'
              }
            >
              {publishState.kind === 'pending'
                ? 'Publishing…'
                : 'Publish as reviewed'}
            </button>
          ) : null}
        </section>
      </div>
    </div>
  )
}
