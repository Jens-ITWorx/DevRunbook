'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState, type FormEvent } from 'react'
import type { SupportedLocale } from '../presentation/presentation-model'

import styles from './integration-presentation.module.css'

export interface GiteaConnectionFormProps {
  readonly canWrite: boolean
  readonly submissionAction: string | null
  readonly locale?: SupportedLocale
}

export function GiteaConnectionForm({
  canWrite,
  submissionAction,
  locale = 'en',
}: GiteaConnectionFormProps) {
  const nl = locale === 'nl'
  const t = (english: string, dutch: string) => (nl ? dutch : english)
  const router = useRouter()
  const formRef = useRef<HTMLFormElement>(null)
  const [status, setStatus] = useState<
    | { readonly kind: 'idle' | 'pending' }
    | { readonly kind: 'error'; readonly message: string }
  >({ kind: 'idle' })
  const enabled = canWrite && submissionAction !== null

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!enabled || !submissionAction || status.kind === 'pending') return
    const form = event.currentTarget
    const values = new FormData(form)
    setStatus({ kind: 'pending' })
    try {
      const response = await fetch(submissionAction, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          displayName: values.get('displayName'),
          baseUrl: values.get('baseUrl'),
          token: values.get('token'),
          allowPrivateHttp: values.get('allowPrivateHttp') === 'true',
        }),
      })
      const body = (await response.json()) as {
        readonly id?: string
        readonly error?: { readonly message?: string }
      }
      if (!response.ok || !body.id) {
        throw new Error(
          body.error?.message ??
            t(
              'The Gitea connection could not be saved.',
              'De Gitea-koppeling kon niet worden opgeslagen.',
            ),
        )
      }
      form.reset()
      router.push(`/settings/integrations/gitea/${encodeURIComponent(body.id)}`)
      router.refresh()
    } catch (error) {
      const token = formRef.current?.elements.namedItem('token')
      if (token instanceof HTMLInputElement) token.value = ''
      setStatus({
        kind: 'error',
        message:
          error instanceof Error
            ? error.message
            : t(
                'The Gitea connection could not be saved.',
                'De Gitea-koppeling kon niet worden opgeslagen.',
              ),
      })
    }
  }
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>
            {t('Read-only forge', 'Ontwikkelplatform alleen-lezen')}
          </p>
          <h1>{t('Connect Gitea', 'Gitea verbinden')}</h1>
          <p>
            {t(
              'DevRunbook will discover repositories and collect bounded evidence. It cannot create commits, branches, issues, releases or pull requests.',
              'DevRunbook zoekt projecten en verzamelt begrensde informatie. Het kan geen commits, branches, issues, releases of pull requests aanmaken.',
            )}
          </p>
        </div>
        <a className={styles.secondaryAction} href="/settings/integrations">
          {t('Cancel', 'Annuleren')}
        </a>
      </header>

      {!canWrite ? (
        <section className={styles.statePanel} role="status">
          <p className={styles.eyebrow}>
            {t('Read-only workspace role', 'Werkruimte alleen-lezen')}
          </p>
          <h2>
            {t(
              'An editor or owner must create this connection.',
              'Een bewerker of eigenaar moet deze koppeling maken.',
            )}
          </h2>
          <p>
            {t(
              'You may review existing connection health and retained snapshots.',
              'Je kunt de status van bestaande koppelingen en bewaarde momentopnamen bekijken.',
            )}
          </p>
        </section>
      ) : submissionAction === null ? (
        <section
          className={styles.statePanel}
          data-tone="warning"
          role="status"
        >
          <p className={styles.eyebrow}>
            {t(
              'Connection service unavailable',
              'Koppelingsdienst niet beschikbaar',
            )}
          </p>
          <h2>
            {t(
              'New connections are temporarily disabled.',
              'Nieuwe koppelingen zijn tijdelijk uitgeschakeld.',
            )}
          </h2>
          <p>
            {t(
              'No token has been submitted or stored. Existing local profiles remain available.',
              'Er is geen token verstuurd of opgeslagen. Bestaande lokale profielen blijven beschikbaar.',
            )}
          </p>
        </section>
      ) : null}

      <form ref={formRef} className={styles.form} onSubmit={submit}>
        <div className={styles.field}>
          <label htmlFor="gitea-display-name">
            {t('Display name', 'Weergavenaam')}
          </label>
          <input
            id="gitea-display-name"
            name="displayName"
            type="text"
            minLength={1}
            maxLength={120}
            autoComplete="off"
            required
            disabled={!enabled}
          />
          <small>
            {t(
              'Use a recognizable name for this workspace connection.',
              'Gebruik een herkenbare naam voor deze koppeling.',
            )}
          </small>
        </div>
        <div className={styles.field}>
          <label htmlFor="gitea-base-url">
            {t('Gitea base URL', 'Gitea-basisadres')}
          </label>
          <input
            id="gitea-base-url"
            name="baseUrl"
            type="url"
            inputMode="url"
            placeholder="https://gitea.example.com"
            autoComplete="url"
            required
            disabled={!enabled}
          />
          <small>
            {t(
              'HTTPS is required unless the operator explicitly allows this private host.',
              'HTTPS is verplicht, tenzij de beheerder deze private host uitdrukkelijk toestaat.',
            )}
          </small>
        </div>
        <div className={styles.field}>
          <label htmlFor="gitea-token">
            {t('Access token', 'Toegangstoken')}
          </label>
          <input
            id="gitea-token"
            name="token"
            type="password"
            minLength={4}
            maxLength={4096}
            autoComplete="new-password"
            required
            disabled={!enabled}
          />
          <small>
            {t(
              'Write-only: the token is encrypted after submission and is never displayed again. Use the minimum repository-read permissions supported by your Gitea version.',
              'Alleen voor invoer: het token wordt na verzenden versleuteld en nooit opnieuw getoond. Gebruik de minimale leesrechten voor projecten die je Gitea-versie ondersteunt.',
            )}
          </small>
        </div>
        <label className={styles.choice}>
          <input
            name="allowPrivateHttp"
            type="checkbox"
            value="true"
            disabled={!enabled}
          />
          <strong>
            {t(
              'Allow operator-approved private HTTP',
              'Door beheerder goedgekeurde private HTTP toestaan',
            )}
          </strong>
          <small>
            {t(
              'Use only for a private host explicitly allowlisted by this DevRunbook operator. Public or unapproved HTTP targets remain blocked.',
              'Gebruik dit alleen voor een private host die de DevRunbook-beheerder uitdrukkelijk heeft toegestaan. Publieke of niet-goedgekeurde HTTP-doelen blijven geblokkeerd.',
            )}
          </small>
        </label>
        <div className={styles.formActions}>
          <button
            className={styles.primaryAction}
            type="submit"
            disabled={!enabled || status.kind === 'pending'}
          >
            {status.kind === 'pending'
              ? t('Testing connection...', 'Koppeling testen…')
              : t('Save connection', 'Koppeling opslaan')}
          </button>
          <a className={styles.secondaryAction} href="/settings/integrations">
            {t('Return to integrations', 'Terug naar koppelingen')}
          </a>
        </div>
        {status.kind === 'error' ? (
          <div className={styles.statePanel} data-tone="danger" role="alert">
            <p>{status.message}</p>
            <p>
              {t(
                'The access token was cleared and was not retained.',
                'Het toegangstoken is leeggemaakt en niet bewaard.',
              )}
            </p>
          </div>
        ) : null}
      </form>
    </div>
  )
}
