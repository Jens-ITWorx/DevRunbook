'use client'

import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import type { SupportedLocale } from '../presentation/presentation-model'

import type { RepositoryDiscoveryPresentation } from './integration-presentation-model'
import styles from './integration-presentation.module.css'

export interface RepositoryDiscoveryProps {
  readonly discovery: RepositoryDiscoveryPresentation
  readonly canWrite: boolean
  readonly importAction: string | null
  readonly nextPageHref: string | null
  readonly locale?: SupportedLocale
}

export function RepositoryDiscovery({
  discovery,
  canWrite,
  importAction,
  nextPageHref,
  locale = 'en',
}: RepositoryDiscoveryProps) {
  const nl = locale === 'nl'
  const t = (en: string, nlValue: string) => (nl ? nlValue : en)
  const router = useRouter()
  const [status, setStatus] = useState<
    | { readonly kind: 'idle' | 'pending' | 'success' }
    | { readonly kind: 'error'; readonly message: string }
  >({ kind: 'idle' })
  const canImport =
    canWrite && importAction !== null && discovery.status === 'ready'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canImport || !importAction || status.kind === 'pending') return
    const values = new FormData(event.currentTarget)
    const externalId = values.get('externalId')
    if (typeof externalId !== 'string' || externalId.length === 0) {
      setStatus({
        kind: 'error',
        message: t(
          'Select a repository to import.',
          'Kies een project om te importeren.',
        ),
      })
      return
    }
    setStatus({ kind: 'pending' })
    try {
      const response = await fetch(importAction, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ externalId }),
      })
      const body = (await response.json().catch(() => null)) as {
        readonly repositoryId?: string
        readonly error?: { readonly message?: string }
      } | null
      if (!response.ok || !body?.repositoryId) {
        throw new Error(
          body?.error?.message ??
            t(
              'The repository could not be imported.',
              'Het project kon niet worden geïmporteerd.',
            ),
        )
      }
      setStatus({ kind: 'success' })
      router.refresh()
    } catch (error) {
      setStatus({
        kind: 'error',
        message:
          error instanceof Error
            ? error.message
            : t(
                'The repository could not be imported.',
                'Het project kon niet worden geïmporteerd.',
              ),
      })
    }
  }
  return (
    <section
      className={`${styles.page} ${styles.section}`}
      aria-labelledby="discovery-title"
    >
      <div className={styles.sectionHeading}>
        <div>
          <p className={styles.eyebrow}>
            {t('Repository discovery', 'Projecten zoeken')}
          </p>
          <h2 id="discovery-title">
            {t('Accessible repositories', 'Toegankelijke projecten')}
          </h2>
        </div>
        <p className={styles.muted}>
          {t(
            'Selection starts bounded, read-only evidence collection.',
            'Een keuze start begrensde informatieverzameling met alleen-lezen toegang.',
          )}
        </p>
      </div>

      {discovery.status !== 'ready' ? (
        <div className={styles.statePanel} data-tone="warning" role="status">
          <h3>
            {discovery.status === 'unavailable'
              ? t('Discovery unavailable', 'Zoeken niet beschikbaar')
              : t('Discovery degraded', 'Zoeken beperkt beschikbaar')}
          </h3>
          <p>
            {discovery.message ??
              t(
                'Repository discovery cannot be completed right now.',
                'Projecten zoeken kan nu niet worden afgerond.',
              )}
          </p>
          <p>
            {t(
              'Already imported profiles and their last completed snapshots remain usable.',
              'Eerder geïmporteerde profielen en hun laatste volledige momentopnamen blijven bruikbaar.',
            )}
          </p>
        </div>
      ) : discovery.items.length === 0 ? (
        <div className={styles.statePanel}>
          <h3>
            {t(
              'No accessible repositories found.',
              'Geen toegankelijke projecten gevonden.',
            )}
          </h3>
          <p>
            {t(
              'Review the token permissions, then test the connection again.',
              'Controleer de tokenrechten en test de koppeling opnieuw.',
            )}
          </p>
        </div>
      ) : (
        <form className={styles.form} onSubmit={submit}>
          <fieldset
            className={styles.fieldset}
            disabled={!canImport || status.kind === 'pending'}
          >
            <legend>
              {t(
                'Select one repository to import',
                'Kies één project om te importeren',
              )}
            </legend>
            {discovery.items.map((repository) => (
              <label className={styles.choice} key={repository.externalId}>
                <input
                  type="radio"
                  name="externalId"
                  value={repository.externalId}
                  required
                  disabled={repository.importedRepositoryId !== null}
                />
                <strong>
                  {repository.owner}/{repository.name}
                </strong>
                <small>
                  {repository.importedRepositoryId
                    ? t('Already imported', 'Al geïmporteerd')
                    : `${repository.defaultBranch ?? t('Unknown default branch', 'Onbekende standaardbranch')}${repository.archived ? ` · ${t('archived', 'gearchiveerd')}` : ''}`}
                </small>
              </label>
            ))}
          </fieldset>
          <div className={styles.formActions}>
            <button
              className={styles.primaryAction}
              type="submit"
              disabled={!canImport || status.kind === 'pending'}
            >
              {status.kind === 'pending'
                ? t('Importing repository...', 'Project importeren…')
                : t(
                    'Import and collect snapshot',
                    'Importeren en momentopname verzamelen',
                  )}
            </button>
            {!canWrite ? (
              <p className={styles.muted}>
                {t(
                  'Viewer access cannot import repositories.',
                  'Een kijker kan geen projecten importeren.',
                )}
              </p>
            ) : null}
          </div>
          {status.kind === 'error' ? (
            <div className={styles.statePanel} data-tone="danger" role="alert">
              <p>{status.message}</p>
              <p>
                {t(
                  'No repository selection or retained snapshot was changed.',
                  'Er is geen projectkeuze of bewaarde momentopname gewijzigd.',
                )}
              </p>
            </div>
          ) : status.kind === 'success' ? (
            <div
              className={styles.statePanel}
              data-tone="positive"
              role="status"
              aria-live="polite"
            >
              <p>
                {t(
                  'Repository import queued. Refreshing snapshot status…',
                  'Projectimport ingepland. Status van de momentopname vernieuwen…',
                )}
              </p>
            </div>
          ) : null}
        </form>
      )}
      {nextPageHref ? (
        <div className={styles.inlineActions}>
          <a className={styles.secondaryAction} href={nextPageHref}>
            {t('Next repository page', 'Volgende pagina met projecten')}
          </a>
        </div>
      ) : null}
    </section>
  )
}
