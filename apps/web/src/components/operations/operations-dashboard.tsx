'use client'

import { useState } from 'react'

import styles from './operations.module.css'
import type { SupportedLocale } from '../presentation/presentation-model'

export interface OperationsJobView {
  readonly id: string
  readonly type: string
  readonly state: string
  readonly attemptCount: number
  readonly maxAttempts: number
  readonly errorCode: string | null
  readonly errorDetail: string | null
  readonly retryable: boolean
  readonly updatedAt: string
}

export interface AuditEventView {
  readonly id: string
  readonly action: string
  readonly resourceType: string
  readonly outcome: string
  readonly occurredAt: string
}

export interface SystemStatusView {
  readonly appVersion: string
  readonly schemaMigrationCount: number
  readonly databaseBytes: number
  readonly artifactBytes: number
  readonly artifactDiskTotalBytes: number
  readonly artifactDiskAvailableBytes: number
  readonly failedJobs: number
  readonly lastGiteaSyncAt: string | null
  readonly lastObservedBackupAt: string | null
}

const timestampFormatters: Record<SupportedLocale, Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }),
  nl: new Intl.DateTimeFormat('nl-BE', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }),
}

function timestamp(value: string, locale: SupportedLocale): string {
  return `${timestampFormatters[locale].format(new Date(value))} UTC`
}

function bytes(value: number, locale: SupportedLocale): string {
  return new Intl.NumberFormat(locale === 'nl' ? 'nl-BE' : 'en', {
    style: 'unit',
    unit: value >= 1_073_741_824 ? 'gigabyte' : 'megabyte',
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(value / (value >= 1_073_741_824 ? 1_073_741_824 : 1_048_576))
}

function jobTitle(type: string, locale: SupportedLocale): string {
  return type === 'gitea.repository-snapshot'
    ? locale === 'nl'
      ? 'Projectcontext vernieuwen'
      : 'Refresh project context'
    : type.replaceAll(/[._-]+/gu, ' ')
}

function problemAction(
  code: string | null,
  locale: SupportedLocale,
): string | null {
  if (!code) return null
  if (/rate_limited/iu.test(code))
    return locale === 'nl'
      ? 'Gitea beperkt aanvragen. Wacht even en probeer daarna veilig opnieuw.'
      : 'Gitea is limiting requests. Wait briefly, then retry safely.'
  if (/permission|auth/iu.test(code))
    return locale === 'nl'
      ? 'Controleer de rechten van het Gitea-token in Instellingen en probeer opnieuw.'
      : 'Check the Gitea token permissions in Settings, then retry.'
  if (/remote_unavailable|tls|network/iu.test(code))
    return locale === 'nl'
      ? 'Controleer de Gitea-verbinding en TLS-configuratie en probeer opnieuw.'
      : 'Check Gitea connectivity and TLS configuration, then retry.'
  return locale === 'nl'
    ? 'Open Technische details, controleer de veilige foutcode en probeer opnieuw wanneer de oorzaak is opgelost.'
    : 'Open Technical details, verify the safe error code and retry when the cause is resolved.'
}

export function OperationsDashboard({
  jobs,
  auditEvents,
  canRetry,
  systemStatus,
  degradedMessage,
  locale = 'en',
}: {
  readonly jobs: readonly OperationsJobView[]
  readonly auditEvents: readonly AuditEventView[]
  readonly canRetry: boolean
  readonly systemStatus: SystemStatusView | null
  readonly degradedMessage?: string
  readonly locale?: SupportedLocale
}) {
  const nl = locale === 'nl'
  const t = (en: string, dutch: string) => (nl ? dutch : en)
  const [retrying, setRetrying] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  async function retry(jobId: string) {
    setRetrying(jobId)
    setMessage(null)
    try {
      const response = await fetch(`/api/v1/jobs/${jobId}/retry`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { message?: string }
        } | null
        throw new Error(
          payload?.error?.message ??
            t('Retry was not accepted', 'Opnieuw proberen is niet aanvaard'),
        )
      }
      setMessage(
        t(
          'Retry queued. Refresh to follow the worker result.',
          'Nieuwe poging ingepland. Vernieuw om het resultaat te volgen.',
        ),
      )
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : t('Retry was not accepted', 'Opnieuw proberen is niet aanvaard'),
      )
    } finally {
      setRetrying(null)
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <p className={styles.eyebrow}>{t('Operations', 'Systeemwerking')}</p>
        <h1>
          {t('Queue and governance history', 'Wachtrij en controlehistoriek')}
        </h1>
        <p>
          {t(
            'Inspect bounded worker state, actionable safe failures and append-only workspace audit evidence.',
            'Controleer de begrensde achtergrondverwerking, veilige oplosbare fouten en de alleen-toevoegen controlehistoriek van de werkruimte.',
          )}
        </p>
      </header>

      {degradedMessage ? (
        <div className={styles.degraded} role="alert">
          <strong>
            {t(
              'Operations data is degraded.',
              'Systeemgegevens zijn beperkt beschikbaar.',
            )}
          </strong>{' '}
          {degradedMessage}
        </div>
      ) : null}
      {message ? (
        <p className={styles.notice} role="status" aria-live="polite">
          {message}
        </p>
      ) : null}

      <section className={styles.panel} aria-labelledby="health-title">
        <div className={styles.panelHeading}>
          <div>
            <p className={styles.eyebrow}>
              {t('System overview', 'Systeemoverzicht')}
            </p>
            <h2 id="health-title">
              {t('What needs attention?', 'Wat vereist aandacht?')}
            </h2>
          </div>
        </div>
        {systemStatus ? (
          <div className={styles.healthGrid}>
            <article>
              <strong>
                {t('Application and database', 'Applicatie en database')}
              </strong>
              <span className={styles.healthy}>
                {t('Available', 'Beschikbaar')}
              </span>
              <p>
                {t('Database size', 'Databasegrootte')}:{' '}
                {bytes(systemStatus.databaseBytes, locale)}
              </p>
            </article>
            <article>
              <strong>{t('Worker queue', 'Achtergrondwachtrij')}</strong>
              <span
                className={
                  systemStatus.failedJobs ? styles.problem : styles.healthy
                }
              >
                {systemStatus.failedJobs
                  ? `${systemStatus.failedJobs} ${nl ? 'mislukte taak' : 'failed job'}${systemStatus.failedJobs === 1 || nl ? '' : 's'}`
                  : t('No failed jobs', 'Geen mislukte taken')}
              </span>
              <p>
                {t(
                  'Retryable failures expose a safe action below.',
                  'Fouten die opnieuw kunnen worden geprobeerd tonen hieronder een veilige actie.',
                )}
              </p>
            </article>
            <article>
              <strong>{t('Artifact storage', 'Bestandsopslag')}</strong>
              <span
                className={
                  systemStatus.artifactDiskAvailableBytes /
                    systemStatus.artifactDiskTotalBytes <
                  0.15
                    ? styles.problem
                    : styles.healthy
                }
              >
                {bytes(systemStatus.artifactDiskAvailableBytes, locale)}{' '}
                {t('available', 'beschikbaar')}
              </span>
              <p>
                {bytes(systemStatus.artifactBytes, locale)}{' '}
                {t('managed artifacts', 'beheerde bestanden')}
              </p>
            </article>
            <article>
              <strong>{t('Backup evidence', 'Back-upbewijs')}</strong>
              <span
                className={
                  systemStatus.lastObservedBackupAt
                    ? styles.healthy
                    : styles.problem
                }
              >
                {systemStatus.lastObservedBackupAt
                  ? `${t('Observed', 'Waargenomen')} ${timestamp(systemStatus.lastObservedBackupAt, locale)}`
                  : t(
                      'No successful backup observed',
                      'Geen geslaagde back-up waargenomen',
                    )}
              </span>
              <p>
                {t(
                  'DevRunbook reports only evidence recorded by an operator or backup integration; it cannot infer external backup success.',
                  'DevRunbook toont alleen bewijs dat een beheerder of back-upkoppeling registreerde; extern back-upsucces kan niet worden afgeleid.',
                )}
              </p>
            </article>
            <article>
              <strong>{t('Gitea context', 'Gitea-context')}</strong>
              <span>
                {systemStatus.lastGiteaSyncAt
                  ? timestamp(systemStatus.lastGiteaSyncAt, locale)
                  : t(
                      'No completed sync observed',
                      'Geen voltooide synchronisatie waargenomen',
                    )}
              </span>
            </article>
          </div>
        ) : (
          <p className={styles.empty}>
            {t(
              'System status is temporarily unavailable.',
              'De systeemstatus is tijdelijk niet beschikbaar.',
            )}
          </p>
        )}
        {systemStatus ? (
          <details className={styles.technicalDetails}>
            <summary>{t('Technical details', 'Technische details')}</summary>
            <dl>
              <div>
                <dt>{t('Application version', 'Applicatieversie')}</dt>
                <dd>{systemStatus.appVersion}</dd>
              </div>
              <div>
                <dt>{t('Schema migrations', 'Schemamigraties')}</dt>
                <dd>{systemStatus.schemaMigrationCount}</dd>
              </div>
              <div>
                <dt>{t('Artifact filesystem', 'Bestandssysteem')}</dt>
                <dd>{bytes(systemStatus.artifactDiskTotalBytes, locale)}</dd>
              </div>
            </dl>
          </details>
        ) : null}
      </section>

      <section className={styles.panel} aria-labelledby="jobs-title">
        <div className={styles.panelHeading}>
          <div>
            <p className={styles.eyebrow}>
              {t('Worker queue', 'Achtergrondwachtrij')}
            </p>
            <h2 id="jobs-title">{t('Recent jobs', 'Recente taken')}</h2>
          </div>
          <span>
            {jobs.length} {t('shown', 'getoond')}
          </span>
        </div>
        {jobs.length === 0 ? (
          <p className={styles.empty}>
            {t(
              'No queued or completed jobs yet.',
              'Nog geen ingeplande of voltooide taken.',
            )}
          </p>
        ) : (
          <div className={styles.tableScroll} tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('Job', 'Taak')}</th>
                  <th scope="col">{t('State', 'Status')}</th>
                  <th scope="col">{t('Outcome', 'Resultaat')}</th>
                  <th scope="col">{t('Safe failure', 'Veilige fout')}</th>
                  <th scope="col">{t('Updated', 'Bijgewerkt')}</th>
                  <th scope="col">
                    <span className={styles.srOnly}>
                      {t('Actions', 'Acties')}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id}>
                    <td>
                      <strong>{jobTitle(job.type, locale)}</strong>
                    </td>
                    <td>
                      <span className={styles.state} data-state={job.state}>
                        {nl
                          ? ((
                              {
                                queued: 'ingepland',
                                running: 'bezig',
                                succeeded: 'geslaagd',
                                failed: 'mislukt',
                              } as Record<string, string>
                            )[job.state] ?? job.state)
                          : job.state}
                      </span>
                    </td>
                    <td>
                      <span>
                        {job.state === 'failed'
                          ? t('Needs attention', 'Vereist aandacht')
                          : t('Processed', 'Verwerkt')}
                      </span>
                    </td>
                    <td>
                      {job.errorCode ? (
                        <>
                          <code>{job.errorCode}</code>
                          <small>{job.errorDetail}</small>
                          <small>{problemAction(job.errorCode, locale)}</small>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{timestamp(job.updatedAt, locale)}</td>
                    <td>
                      {canRetry && job.retryable ? (
                        <button
                          type="button"
                          disabled={retrying !== null}
                          onClick={() => void retry(job.id)}
                        >
                          {retrying === job.id
                            ? t('Queuing…', 'Inplannen…')
                            : t('Retry safely', 'Veilig opnieuw proberen')}
                        </button>
                      ) : null}
                      <details className={styles.rowDetails}>
                        <summary>
                          {t('Technical details', 'Technische details')}
                        </summary>
                        <code>{job.id}</code>
                        <small>
                          {t('Attempts', 'Pogingen')}: {job.attemptCount} /{' '}
                          {job.maxAttempts}
                        </small>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={styles.panel} aria-labelledby="audit-title">
        <div className={styles.panelHeading}>
          <div>
            <p className={styles.eyebrow}>
              {t('Governance trail', 'Controlehistoriek')}
            </p>
            <h2 id="audit-title">
              {t('Recent audit events', 'Recente controlegebeurtenissen')}
            </h2>
          </div>
          <span>
            {auditEvents.length} {t('shown', 'getoond')}
          </span>
        </div>
        {auditEvents.length === 0 ? (
          <p className={styles.empty}>
            {t(
              'No audit events are visible in this scope.',
              'Binnen dit bereik zijn geen controlegebeurtenissen zichtbaar.',
            )}
          </p>
        ) : (
          <ol className={styles.timeline}>
            {auditEvents.map((event) => (
              <li key={event.id}>
                <span className={styles.outcome} data-outcome={event.outcome}>
                  {nl
                    ? ((
                        {
                          success: 'geslaagd',
                          failure: 'mislukt',
                          denied: 'geweigerd',
                        } as Record<string, string>
                      )[event.outcome] ?? event.outcome)
                    : event.outcome}
                </span>
                <div>
                  <strong>{event.action}</strong>
                  <p>
                    {event.resourceType} · {timestamp(event.occurredAt, locale)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}
