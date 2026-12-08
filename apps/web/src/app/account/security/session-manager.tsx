'use client'

import { useEffect, useState } from 'react'

import type { SupportedLocale } from '../../../components/presentation/presentation-model'

interface SessionView {
  readonly id: string
  readonly createdAt: string
  readonly lastSeenAt: string
  readonly current: boolean
  readonly userAgentSummary?: string
}

export function SessionManager({
  locale,
}: {
  readonly locale: SupportedLocale
}) {
  const [sessions, setSessions] = useState<readonly SessionView[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const nl = locale === 'nl'

  async function load() {
    try {
      const response = await fetch('/api/v1/auth/sessions')
      if (!response.ok) throw new Error('load failed')
      setSessions((await response.json()) as readonly SessionView[])
      setState('ready')
    } catch {
      setState('error')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function revoke(sessionId: string) {
    const response = await fetch(
      '/api/v1/auth/sessions/' + encodeURIComponent(sessionId),
      { method: 'DELETE' },
    )
    if (!response.ok) {
      setState('error')
      return
    }
    await load()
  }

  return (
    <section className="drb-panel" aria-labelledby="sessions-title">
      <h2 id="sessions-title">{nl ? 'Actieve sessies' : 'Active sessions'}</h2>
      <div aria-live="polite">
        {state === 'loading' ? (
          <p>{nl ? 'Sessies laden…' : 'Loading sessions…'}</p>
        ) : null}
        {state === 'error' ? (
          <p role="alert">
            {nl
              ? 'Sessies konden niet worden geladen. Probeer opnieuw.'
              : 'Sessions could not be loaded. Please try again.'}
          </p>
        ) : null}
      </div>
      {state === 'ready' && sessions.length === 0 ? (
        <p>
          {nl
            ? 'Er zijn geen actieve sessies gevonden.'
            : 'No active sessions were found.'}
        </p>
      ) : null}
      {state === 'ready' ? (
        <ul>
          {sessions.map((session) => (
            <li key={session.id}>
              <strong>
                {session.current
                  ? nl
                    ? 'Deze sessie'
                    : 'This session'
                  : nl
                    ? 'Aangemelde sessie'
                    : 'Signed-in session'}
              </strong>
              <span>
                {session.userAgentSummary ??
                  (nl
                    ? 'Apparaatgegevens niet beschikbaar'
                    : 'Device details unavailable')}
              </span>
              <span>
                {nl ? 'Laatst actief' : 'Last active'}{' '}
                {new Intl.DateTimeFormat(locale, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                }).format(new Date(session.lastSeenAt))}
              </span>
              {!session.current ? (
                <button onClick={() => void revoke(session.id)} type="button">
                  {nl ? 'Sessie intrekken' : 'Revoke session'}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
