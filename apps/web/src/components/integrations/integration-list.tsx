import type { GiteaIntegrationSummaryPresentation } from './integration-presentation-model'
import type { SupportedLocale } from '../presentation/presentation-model'
import styles from './integration-presentation.module.css'
import { IntegrationStatusBadge } from './integration-status-badge'

export interface IntegrationListProps {
  readonly integrations: readonly GiteaIntegrationSummaryPresentation[]
  readonly canWrite: boolean
  readonly degradedMessage?: string
  readonly locale?: SupportedLocale
}

function timestamp(value: string | null, nl: boolean): string {
  return value
    ? value.slice(0, 16).replace('T', ' ')
    : nl
      ? 'Nog niet gecontroleerd'
      : 'Not checked yet'
}

export function IntegrationList({
  integrations,
  canWrite,
  degradedMessage,
  locale = 'en',
}: IntegrationListProps) {
  const nl = locale === 'nl'
  const t = (en: string, nlValue: string) => (nl ? nlValue : en)
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>
            {t('Workspace settings', 'Werkruimte-instellingen')}
          </p>
          <h1>{t('Integrations', 'Koppelingen')}</h1>
          <p>
            {t(
              'Connect read-only repository evidence while keeping tokens encrypted and generated work usable when a remote service is offline.',
              'Verbind projectinformatie alleen-lezen. Tokens blijven versleuteld en gegenereerde taken blijven bruikbaar wanneer een externe dienst offline is.',
            )}
          </p>
        </div>
        {canWrite ? (
          <a
            className={styles.primaryAction}
            href="/settings/integrations/gitea/new"
          >
            {t('Connect Gitea', 'Gitea verbinden')}
          </a>
        ) : (
          <span className={styles.badge}>
            {t('Read-only access', 'Alleen-lezen')}
          </span>
        )}
      </header>

      {degradedMessage ? (
        <section
          className={styles.statePanel}
          data-tone="warning"
          role="status"
        >
          <p className={styles.eyebrow}>
            {t('Integration service degraded', 'Koppelingsdienst verstoord')}
          </p>
          <h2>
            {t(
              'Connection metadata is temporarily unavailable.',
              'Koppelingsgegevens zijn tijdelijk niet beschikbaar.',
            )}
          </h2>
          <p>
            {nl
              ? 'De status kon niet worden gelezen. Probeer opnieuw zodra de koppelingsdienst hersteld is.'
              : degradedMessage}
          </p>
          <p>
            {t(
              'Existing manual profiles and retained repository snapshots remain usable.',
              'Bestaande handmatige profielen en bewaarde projectmomentopnamen blijven bruikbaar.',
            )}
          </p>
        </section>
      ) : integrations.length === 0 ? (
        <section
          className={styles.statePanel}
          aria-labelledby="empty-integrations"
        >
          <p className={styles.eyebrow}>
            {t('No connections', 'Geen koppelingen')}
          </p>
          <h2 id="empty-integrations">
            {t(
              'DevRunbook works without Gitea.',
              'DevRunbook werkt zonder Gitea.',
            )}
          </h2>
          <p>
            {t(
              'Add a connection when you want bounded repository discovery and evidence collection. No remote write operations are available.',
              'Voeg een koppeling toe voor begrensde projectdetectie en informatieverzameling. Schrijven naar de externe dienst is niet mogelijk.',
            )}
          </p>
        </section>
      ) : (
        <ul
          className={styles.grid}
          aria-label={t('Gitea connections', 'Gitea-koppelingen')}
        >
          {integrations.map((integration) => (
            <li key={integration.id}>
              <article className={styles.card}>
                <div className={styles.cardHeading}>
                  <div>
                    <p className={styles.eyebrow}>Gitea</p>
                    <h2>{integration.displayName}</h2>
                  </div>
                  <IntegrationStatusBadge
                    health={integration.health}
                    locale={locale}
                  />
                </div>
                <dl className={styles.facts}>
                  <div>
                    <dt>Server</dt>
                    <dd className={styles.code}>{integration.baseUrl}</dd>
                  </div>
                  <div>
                    <dt>{t('Version', 'Versie')}</dt>
                    <dd>
                      {integration.serverVersion ?? t('Unknown', 'Onbekend')}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Repositories', 'Projecten')}</dt>
                    <dd>{integration.repositoryCount}</dd>
                  </div>
                  <div>
                    <dt>{t('Last checked', 'Laatst gecontroleerd')}</dt>
                    <dd>{timestamp(integration.lastCheckedAt, nl)}</dd>
                  </div>
                </dl>
                <a
                  className={styles.cardLink}
                  href={`/settings/integrations/gitea/${encodeURIComponent(integration.id)}`}
                >
                  {t('Review connection', 'Koppeling bekijken')}
                </a>
              </article>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
