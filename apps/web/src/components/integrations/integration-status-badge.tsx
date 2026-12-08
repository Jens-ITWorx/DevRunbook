import type { IntegrationHealthState } from './integration-presentation-model'
import type { SupportedLocale } from '../presentation/presentation-model'
import styles from './integration-presentation.module.css'

const labels = {
  healthy: 'Healthy',
  degraded: 'Degraded',
  'authentication-failed': 'Authentication failed',
  'permission-limited': 'Permission limited',
  'remote-unavailable': 'Remote unavailable',
  disabled: 'Disabled',
} as const satisfies Record<IntegrationHealthState, string>

const tones = {
  healthy: 'positive',
  degraded: 'warning',
  'authentication-failed': 'danger',
  'permission-limited': 'warning',
  'remote-unavailable': 'danger',
  disabled: 'neutral',
} as const satisfies Record<IntegrationHealthState, string>

export function IntegrationStatusBadge({
  health,
  locale = 'en',
}: {
  readonly health: IntegrationHealthState
  readonly locale?: SupportedLocale
}) {
  const localized = {
    healthy: 'Gezond',
    degraded: 'Beperkt',
    'authentication-failed': 'Aanmelding mislukt',
    'permission-limited': 'Beperkte rechten',
    'remote-unavailable': 'Extern niet beschikbaar',
    disabled: 'Uitgeschakeld',
  } as const satisfies Record<IntegrationHealthState, string>
  return (
    <span className={styles.badge} data-tone={tones[health]}>
      {locale === 'nl' ? localized[health] : labels[health]}
    </span>
  )
}
