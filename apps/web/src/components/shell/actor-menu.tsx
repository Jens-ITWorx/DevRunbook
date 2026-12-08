'use client'

import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import type { SupportedLocale } from '../presentation/presentation-model'
import type { ActorPresentation } from './shell-types'

export interface ActorMenuProps {
  readonly actor: ActorPresentation
  readonly profileHref?: string
  readonly securityHref?: string
  readonly logoutAction?: string
  readonly locale?: SupportedLocale
}

export function ActorMenu({
  actor,
  profileHref,
  securityHref,
  logoutAction = '/api/auth/sign-out',
  locale = 'en',
}: ActorMenuProps) {
  const detailsRef = useRef<HTMLDetailsElement>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState(false)
  const nl = locale === 'nl'

  function onKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key !== 'Escape' || !detailsRef.current?.open) return
    event.preventDefault()
    detailsRef.current.open = false
    detailsRef.current.querySelector('summary')?.focus()
  }

  async function signOut(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSigningOut(true)
    setSignOutError(false)
    try {
      const response = await fetch(logoutAction, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: '{}',
      })
      if (!response.ok) throw new Error('sign_out_failed')
      window.location.assign('/login')
    } catch {
      setSigningOut(false)
      setSignOutError(true)
    }
  }

  return (
    <details ref={detailsRef} className="drb-actor-menu" onKeyDown={onKeyDown}>
      <summary
        aria-label={
          nl
            ? 'Accountmenu openen voor ' + actor.displayName
            : 'Open account menu for ' + actor.displayName
        }
      >
        <span className="drb-actor-menu__avatar" aria-hidden="true">
          {actor.initials ?? actor.displayName.slice(0, 2).toUpperCase()}
        </span>
        <span className="drb-actor-menu__identity">
          <strong>{actor.displayName}</strong>
          <small>{actor.email}</small>
          {actor.role ? <small>{actor.role}</small> : null}
        </span>
      </summary>
      <div className="drb-actor-menu__panel">
        {profileHref ? <a href={profileHref}>Account</a> : null}
        {securityHref ? (
          <a href={securityHref}>
            {nl ? 'Wachtwoord en sessies' : 'Password and sessions'}
          </a>
        ) : null}
        <form action={logoutAction} method="post" onSubmit={signOut}>
          <button type="submit" disabled={signingOut}>
            {signingOut
              ? nl
                ? 'Afmelden…'
                : 'Signing out…'
              : nl
                ? 'Afmelden'
                : 'Sign out'}
          </button>
        </form>
        {signOutError ? (
          <p role="alert">
            {nl
              ? 'Afmelden is niet gelukt. Probeer opnieuw.'
              : 'Sign-out failed. Please try again.'}
          </p>
        ) : null}
      </div>
    </details>
  )
}
