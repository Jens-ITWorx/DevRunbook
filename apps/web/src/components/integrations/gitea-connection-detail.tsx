'use client'

import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'

import type {
  CapabilityState,
  GiteaIntegrationDetailPresentation,
} from './integration-presentation-model'
import type { SupportedLocale } from '../presentation/presentation-model'
import styles from './integration-presentation.module.css'
import { IntegrationStatusBadge } from './integration-status-badge'

const capabilityLabels = {
  supported: 'Supported',
  unsupported: 'Unsupported',
  forbidden: 'Permission limited',
  'temporarily-unavailable': 'Temporarily unavailable',
} as const satisfies Record<CapabilityState, string>

const healthMessages = {
  healthy: 'All required read capabilities are available.',
  degraded:
    'Required access works, but one or more optional capabilities are unavailable.',
  'authentication-failed':
    'The stored token was rejected. Rotate it before collecting new evidence.',
  'permission-limited':
    'The connection works with limited permissions. Capabilities degrade individually.',
  'remote-unavailable':
    'Gitea cannot be reached. Retained local snapshots remain usable.',
  disabled:
    'Remote access is disabled. Retained local snapshots remain usable.',
} as const

function timestamp(value: string | null, nl = false): string {
  return value
    ? value.slice(0, 16).replace('T', ' ')
    : nl
      ? 'Nog niet gecontroleerd'
      : 'Not checked yet'
}

export interface GiteaConnectionDetailProps {
  readonly integration: GiteaIntegrationDetailPresentation
  readonly canWrite: boolean
  readonly testAction: string | null
  readonly locale?: SupportedLocale
}

export function GiteaConnectionDetail({
  integration,
  canWrite,
  testAction,
  locale = 'en',
}: GiteaConnectionDetailProps) {
  const router = useRouter()
  const [testing, setTesting] = useState(false)
  const [testFailed, setTestFailed] = useState(false)
  const nl = locale === 'nl'
  const t = (en: string, nlValue: string) => (nl ? nlValue : en)
  const warningTone =
    integration.health === 'healthy'
      ? 'positive'
      : integration.health === 'authentication-failed' ||
          integration.health === 'remote-unavailable'
        ? 'danger'
        : 'warning'
  async function testConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!testAction || testing) return
    setTesting(true)
    setTestFailed(false)
    try {
      const response = await fetch(testAction, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      if (!response.ok) throw new Error('connection_test_failed')
      router.refresh()
    } catch {
      setTestFailed(true)
    } finally {
      setTesting(false)
    }
  }
  return (
    <div className={styles.page}>
      <a className={styles.cardLink} href="/settings/integrations">
        ← {t('Integrations', 'Koppelingen')}
      </a>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>
            {t('Gitea connection', 'Gitea-koppeling')}
          </p>
          <h1>{integration.displayName}</h1>
          <p className={styles.code}>{integration.baseUrl}</p>
        </div>
        <IntegrationStatusBadge health={integration.health} locale={locale} />
      </header>

      <section
        className={styles.statePanel}
        data-tone={warningTone}
        role="status"
      >
        <p className={styles.eyebrow}>
          {t('Connection state', 'Koppelingsstatus')}
        </p>
        <h2>
          {nl
            ? (
                {
                  healthy: 'Alle vereiste leesmogelijkheden zijn beschikbaar.',
                  degraded:
                    'De vereiste toegang werkt, maar optionele mogelijkheden zijn niet allemaal beschikbaar.',
                  'authentication-failed':
                    'Het opgeslagen token werd geweigerd. Vervang het voordat je nieuwe informatie verzamelt.',
                  'permission-limited':
                    'De koppeling werkt met beperkte rechten. Mogelijkheden worden afzonderlijk beperkt.',
                  'remote-unavailable':
                    'Gitea is onbereikbaar. Bewaarde lokale momentopnamen blijven bruikbaar.',
                  disabled:
                    'Externe toegang is uitgeschakeld. Bewaarde lokale momentopnamen blijven bruikbaar.',
                } as const
              )[integration.health]
            : healthMessages[integration.health]}
        </h2>
        <p>
          {t('Last checked', 'Laatst gecontroleerd')}:{' '}
          {timestamp(integration.lastCheckedAt, nl)}.{' '}
          {t(
            'No repository write endpoints are available.',
            'Er zijn geen endpoints beschikbaar die naar projecten schrijven.',
          )}
        </p>
        {integration.warnings.length > 0 ? (
          <ul className={styles.warningList}>
            {integration.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : null}
        <div className={styles.inlineActions}>
          {canWrite && testAction ? (
            <form action={testAction} method="post" onSubmit={testConnection}>
              <button
                className={styles.primaryAction}
                type="submit"
                disabled={testing}
              >
                {testing
                  ? t('Testing…', 'Testen…')
                  : t('Test connection', 'Koppeling testen')}
              </button>
            </form>
          ) : (
            <p className={styles.muted}>
              {canWrite
                ? t(
                    'Connection testing is temporarily unavailable.',
                    'De koppeling testen is tijdelijk niet beschikbaar.',
                  )
                : t(
                    'Viewer access cannot test or change this connection.',
                    'Een kijker kan deze koppeling niet testen of wijzigen.',
                  )}
            </p>
          )}
        </div>
        {testFailed ? (
          <p role="alert">
            {t(
              'The connection test failed. Try again.',
              'De koppelingstest is mislukt. Probeer opnieuw.',
            )}
          </p>
        ) : null}
      </section>

      <section className={styles.section} aria-labelledby="connection-details">
        <div className={styles.sectionHeading}>
          <div>
            <p className={styles.eyebrow}>
              {t('Safe metadata', 'Veilige metadata')}
            </p>
            <h2 id="connection-details">
              {t('Connection details', 'Koppelingsgegevens')}
            </h2>
          </div>
          <p className={styles.muted}>
            {t(
              'Complete credentials are never returned.',
              'Volledige aanmeldgegevens worden nooit teruggegeven.',
            )}
          </p>
        </div>
        <dl className={`${styles.facts} ${styles.panel}`}>
          <div>
            <dt>{t('Authenticated identity', 'Aangemelde identiteit')}</dt>
            <dd>
              {integration.safeIdentity ?? t('Unavailable', 'Niet beschikbaar')}
            </dd>
          </div>
          <div>
            <dt>{t('Server version', 'Serverversie')}</dt>
            <dd>{integration.serverVersion ?? t('Unknown', 'Onbekend')}</dd>
          </div>
          <div>
            <dt>{t('Stored token', 'Opgeslagen token')}</dt>
            <dd>
              {integration.tokenLastFour
                ? `${t('Ends in', 'Eindigt op')} ${integration.tokenLastFour}`
                : t('Stored securely', 'Veilig opgeslagen')}
            </dd>
          </div>
          <div>
            <dt>{t('Imported repositories', 'Geïmporteerde projecten')}</dt>
            <dd>{integration.repositoryCount}</dd>
          </div>
        </dl>
      </section>

      <section className={styles.section} aria-labelledby="capabilities-title">
        <div className={styles.sectionHeading}>
          <div>
            <p className={styles.eyebrow}>
              {t('Capability detection', 'Mogelijkheden detecteren')}
            </p>
            <h2 id="capabilities-title">
              {t('Read access by capability', 'Leestoegang per mogelijkheid')}
            </h2>
          </div>
          <p className={styles.muted}>
            {t(
              'Unavailable optional evidence never blocks local profile use.',
              'Ontbrekende optionele informatie blokkeert het lokale profiel nooit.',
            )}
          </p>
        </div>
        <ul className={styles.capabilityGrid}>
          {integration.capabilities.map((capability) => (
            <li className={styles.card} key={capability.id}>
              <span
                className={styles.badge}
                data-tone={
                  capability.state === 'supported' ? 'positive' : 'warning'
                }
              >
                {nl
                  ? (
                      {
                        supported: 'Ondersteund',
                        unsupported: 'Niet ondersteund',
                        forbidden: 'Beperkte rechten',
                        'temporarily-unavailable': 'Tijdelijk niet beschikbaar',
                      } as const
                    )[capability.state]
                  : capabilityLabels[capability.state]}
              </span>
              <h3>{capability.label}</h3>
              <p className={styles.muted}>{capability.description}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="retained-title">
        <div className={styles.sectionHeading}>
          <div>
            <p className={styles.eyebrow}>
              {t('Local continuity', 'Lokale continuïteit')}
            </p>
            <h2 id="retained-title">
              {t('Imported repositories', 'Geïmporteerde projecten')}
            </h2>
          </div>
        </div>
        {integration.importedRepositories.length === 0 ? (
          <div className={styles.statePanel}>
            <h3>
              {t(
                'No repositories imported yet.',
                'Nog geen projecten geïmporteerd.',
              )}
            </h3>
            <p>
              {t(
                'Discover accessible repositories below when the capability is available.',
                'Zoek hieronder toegankelijke projecten zodra die mogelijkheid beschikbaar is.',
              )}
            </p>
          </div>
        ) : (
          <ul className={styles.repositoryGrid}>
            {integration.importedRepositories.map((repository) => (
              <li className={styles.card} key={repository.id}>
                <span
                  className={styles.badge}
                  data-tone={
                    repository.snapshotState === 'complete'
                      ? 'positive'
                      : 'warning'
                  }
                >
                  {repository.snapshotState.replace('-', ' ')}
                </span>
                <h3>{repository.displayName}</h3>
                <p className={styles.muted}>
                  {t('Default branch', 'Standaardbranch')}:{' '}
                  {repository.defaultBranch ?? t('Unknown', 'Onbekend')}
                </p>
                <p className={styles.muted}>
                  {t('Last snapshot', 'Laatste momentopname')}:{' '}
                  {timestamp(repository.lastSnapshotAt, nl)}
                </p>
                {repository.lastSnapshotRetained ? (
                  <p className={styles.muted}>
                    {t(
                      'Last verified snapshot retained during the current outage.',
                      'De laatste gecontroleerde momentopname blijft bewaard tijdens de huidige storing.',
                    )}
                  </p>
                ) : null}
                <a
                  className={styles.cardLink}
                  href={`/repositories/${encodeURIComponent(repository.id)}`}
                >
                  {t('Open local profile', 'Lokaal profiel openen')}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
