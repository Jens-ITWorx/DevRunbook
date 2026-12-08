'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState, type FormEvent } from 'react'

import styles from './prompt-lab.module.css'
import type { SupportedLocale } from '../presentation/presentation-model'

interface ImportErrorBody {
  readonly error?: {
    readonly code?: string
    readonly message?: string
    readonly details?: readonly {
      readonly path?: string
      readonly code?: string
      readonly message?: string
      readonly remediation?: string
    }[]
  }
}

export function PromptLabImport({
  canWrite,
  locale = 'en',
}: {
  readonly canWrite: boolean
  readonly locale?: SupportedLocale
}) {
  const nl = locale === 'nl'
  const t = (en: string, dutch: string) => (nl ? dutch : en)
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<
    | { readonly kind: 'idle' | 'pending' }
    | {
        readonly kind: 'error'
        readonly message: string
        readonly issues: readonly string[]
      }
  >({ kind: 'idle' })

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const file = inputRef.current?.files?.item(0)
    if (!canWrite || !file || status.kind === 'pending') return
    setStatus({ kind: 'pending' })
    try {
      const response = await fetch('/api/v1/playbook-imports', {
        method: 'POST',
        headers: { 'content-type': 'application/zip' },
        body: file,
      })
      const body = (await response.json()) as ImportErrorBody & {
        readonly versionId?: string
      }
      if (!response.ok || !body.versionId) {
        const issues =
          body.error?.details?.map((issue) =>
            [issue.path, issue.message, issue.remediation]
              .filter(Boolean)
              .join(' — '),
          ) ?? []
        throw Object.assign(
          new Error(
            body.error?.message ??
              t(
                'The archive could not be imported. Check the package and try again.',
                'Het archief kon niet worden geïmporteerd. Controleer het pakket en probeer opnieuw.',
              ),
          ),
          { issues },
        )
      }
      router.push(`/prompt-lab/${encodeURIComponent(body.versionId)}`)
      router.refresh()
    } catch (error) {
      const described = error as Error & { readonly issues?: readonly string[] }
      setStatus({
        kind: 'error',
        message:
          described.message ||
          t(
            'The archive could not be imported. Check your connection and retry.',
            'Het archief kon niet worden geïmporteerd. Controleer je verbinding en probeer opnieuw.',
          ),
        issues: described.issues ?? [],
      })
    }
  }

  return (
    <form className={styles.importPanel} onSubmit={submit}>
      <div>
        <p className={styles.eyebrow}>
          {t('Package import', 'Pakket importeren')}
        </p>
        <h2>
          {t(
            'Bring in a complete Runbook Package',
            'Importeer een volledig Runbook-pakket',
          )}
        </h2>
        <p>
          {t(
            'The archive is inspected and validated in memory before a private, evidence-neutral draft is created. Imported content is never executed.',
            'Het archief wordt in het geheugen gecontroleerd voordat een eigen, bewijsneutraal concept wordt gemaakt. Geïmporteerde inhoud wordt nooit uitgevoerd.',
          )}
        </p>
      </div>
      <label className={styles.fileControl} htmlFor="playbook-archive">
        <span>{t('Package ZIP', 'Pakket-ZIP')}</span>
        <input
          ref={inputRef}
          id="playbook-archive"
          name="archive"
          type="file"
          accept=".zip,application/zip"
          required
          disabled={!canWrite || status.kind === 'pending'}
        />
      </label>
      <button
        className={styles.primaryAction}
        type="submit"
        disabled={!canWrite || status.kind === 'pending'}
      >
        {status.kind === 'pending'
          ? t('Validating archive…', 'Archief controleren…')
          : t('Import as draft', 'Als concept importeren')}
      </button>
      {!canWrite ? (
        <p className={styles.muted}>
          {t(
            'An editor or owner can import packages.',
            'Een bewerker of eigenaar kan pakketten importeren.',
          )}
        </p>
      ) : null}
      {status.kind === 'error' ? (
        <section className={styles.errorSummary} role="alert" tabIndex={-1}>
          <strong>
            {t('Archive not imported', 'Archief niet geïmporteerd')}
          </strong>
          <p>{status.message}</p>
          {status.issues.length > 0 ? (
            <ul>
              {status.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </form>
  )
}
