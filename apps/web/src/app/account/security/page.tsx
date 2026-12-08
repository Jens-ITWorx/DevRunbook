import { cookies, headers } from 'next/headers'

import { detectLocale } from '../../../components/presentation/presentation-model'
import { resolveAuthenticatedPageContext } from '../../../server/authenticated-page-context'
import { SessionManager } from './session-manager'

export const dynamic = 'force-dynamic'

export default async function AccountSecurityPage() {
  await resolveAuthenticatedPageContext('/account/security')
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const nl = locale === 'nl'
  return (
    <section className="drb-page" aria-labelledby="security-title">
      <header className="drb-page-header">
        <p>{nl ? 'Accountbeveiliging' : 'Account security'}</p>
        <h1 id="security-title">
          {nl ? 'Wachtwoord en sessies' : 'Password and sessions'}
        </h1>
        <p>
          {nl
            ? 'Controleer aangemelde apparaten en trek onbekende toegang in.'
            : 'Review signed-in devices and revoke access you no longer recognize.'}
        </p>
      </header>
      <SessionManager locale={locale} />
      <section className="drb-panel" aria-labelledby="password-title">
        <h2 id="password-title">{nl ? 'Wachtwoord' : 'Password'}</h2>
        <p>
          {nl
            ? 'Een wachtwoordwijziging meldt bestaande sessies af om je account te beschermen.'
            : 'Password changes sign out existing sessions for your protection.'}
        </p>
        <a href="/reset-password">
          {nl ? 'Wachtwoord veilig herstellen' : 'Reset password securely'}
        </a>
      </section>
    </section>
  )
}
