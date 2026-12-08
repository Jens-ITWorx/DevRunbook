import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'

import { getAuth } from '../../auth/auth'
import {
  detectLocale,
  isPresentationMode,
} from '../../components/presentation/presentation-model'
import { resolveAuthenticatedPageContext } from '../../server/authenticated-page-context'
import { PresentationPreferences } from './presentation-preferences'

export const dynamic = 'force-dynamic'

export default async function AccountPage() {
  const cookieStore = await cookies()
  const requestHeaders = await headers()
  const [actor, session] = await Promise.all([
    resolveAuthenticatedPageContext('/account'),
    getAuth().api.getSession({ headers: requestHeaders }),
  ])
  if (!session) redirect('/login?returnTo=%2Faccount')
  const modeCookie = cookieStore.get('devrunbook_mode')?.value
  const mode = isPresentationMode(modeCookie) ? modeCookie : 'simple'
  const locale = detectLocale(
    cookieStore.get('devrunbook_locale')?.value,
    requestHeaders.get('accept-language'),
  )
  const nl = locale === 'nl'
  const role =
    actor.workspaceRole === 'owner'
      ? nl
        ? 'Eigenaar'
        : 'Owner'
      : actor.workspaceRole === 'editor'
        ? nl
          ? 'Bewerker'
          : 'Editor'
        : nl
          ? 'Lezer'
          : 'Viewer'

  return (
    <section className="drb-page" aria-labelledby="account-title">
      <header className="drb-page-header">
        <p>Account</p>
        <h1 id="account-title">{nl ? 'Jouw account' : 'Your account'}</h1>
        <p>
          {nl
            ? 'Bekijk je identiteit, rechten en interfacevoorkeuren.'
            : 'Review your identity, access and interface preferences.'}
        </p>
      </header>
      <section className="drb-panel" aria-labelledby="identity-title">
        <h2 id="identity-title">
          {nl ? 'Identiteit en toegang' : 'Identity and access'}
        </h2>
        <dl>
          <div>
            <dt>{nl ? 'Naam' : 'Name'}</dt>
            <dd>{session.user.name}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{session.user.email}</dd>
          </div>
          <div>
            <dt>{nl ? 'Rol in deze werkruimte' : 'Role in this workspace'}</dt>
            <dd>{role}</dd>
          </div>
        </dl>
        <p>
          <a href="/account/security">
            {nl
              ? 'Wachtwoord en sessies beheren'
              : 'Manage password and sessions'}
          </a>
        </p>
      </section>
      <PresentationPreferences initialLocale={locale} initialMode={mode} />
    </section>
  )
}
