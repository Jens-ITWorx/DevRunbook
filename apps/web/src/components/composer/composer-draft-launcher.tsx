'use client'

import { ArrowRight, LoaderCircle } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import {
  errorMessages,
  initialInputs,
  type ComposerPlaybookModel,
} from './composer-model'
import styles from './composer-workspace.module.css'

interface ComposerDraftLauncherProps {
  readonly playbook: ComposerPlaybookModel
  readonly repositoryProfileRevisionId: string | null
  readonly canWrite: boolean
}

export function ComposerDraftLauncher({
  playbook,
  repositoryProfileRevisionId,
  canWrite,
}: ComposerDraftLauncherProps) {
  const router = useRouter()
  const [state, setState] = useState<'idle' | 'creating' | 'failed'>('idle')
  const [messages, setMessages] = useState<readonly string[]>([])

  async function createDraft() {
    setState('creating')
    setMessages([])
    try {
      const response = await fetch('/api/v1/compositions/drafts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          playbook: { slug: playbook.slug, version: playbook.version },
          repositoryProfileRevisionId,
          workMode: playbook.defaultMode,
          autonomyLevel: playbook.defaultAutonomy,
          inputs: initialInputs(playbook),
          scopeOverrides: { repositoryWideRead: true },
          outputFormat: 'prompt',
        }),
      })
      const body = (await response.json().catch(() => null)) as unknown
      if (response.status === 401) {
        window.location.assign(
          `/login?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`,
        )
        return
      }
      if (!response.ok) {
        setMessages(errorMessages(body))
        setState('failed')
        return
      }
      const id =
        body !== null && typeof body === 'object' && 'id' in body
          ? String(body.id)
          : ''
      if (!id) throw new Error('Draft response did not include an id')
      router.push(`/composer/${encodeURIComponent(id)}`)
    } catch {
      setMessages([
        navigator.onLine
          ? 'The draft service is temporarily unavailable.'
          : 'You are offline. Reconnect before creating a server draft.',
      ])
      setState('failed')
    }
  }

  return (
    <section className={styles.launcher} aria-labelledby="launch-title">
      <p className={styles.eyebrow}>Ready to configure</p>
      <h2 id="launch-title">Open a governed composer draft</h2>
      <p>
        Draft changes are saved to this workspace. No repository command is
        executed and no immutable task exists until final generation.
      </p>
      {messages.length > 0 ? (
        <div className={styles.errorSummary} role="alert">
          <strong>Draft creation failed</strong>
          <ul>
            {messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {canWrite ? (
        <button
          className={styles.primaryButton}
          disabled={state === 'creating'}
          onClick={createDraft}
          type="button"
        >
          {state === 'creating' ? (
            <LoaderCircle aria-hidden="true" className={styles.spin} />
          ) : (
            <ArrowRight aria-hidden="true" />
          )}
          {state === 'creating' ? 'Creating draft…' : 'Create composer draft'}
        </button>
      ) : (
        <p className={styles.readOnly}>Viewer access is read-only.</p>
      )}
      <p className={styles.live} aria-live="polite">
        {state === 'creating' ? 'Creating server draft.' : ''}
      </p>
    </section>
  )
}
