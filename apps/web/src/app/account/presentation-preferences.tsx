'use client'

import { useState } from 'react'

import type {
  PresentationMode,
  SupportedLocale,
} from '../../components/presentation/presentation-model'

export function PresentationPreferences({
  initialMode,
  initialLocale,
}: {
  readonly initialMode: PresentationMode
  readonly initialLocale: SupportedLocale
}) {
  const [mode, setMode] = useState(initialMode)
  const [locale, setLocale] = useState(initialLocale)
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle')
  const nl = initialLocale === 'nl'

  async function save() {
    setState('saving')
    const response = await fetch('/api/v1/account/presentation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode, locale }),
    }).catch(() => null)
    if (!response?.ok) {
      setState('failed')
      return
    }
    window.location.reload()
  }

  return (
    <section className="drb-panel" aria-labelledby="presentation-title">
      <h2 id="presentation-title">Interface</h2>
      <label htmlFor="presentation-mode">
        {nl ? 'Weergave' : 'Interface mode'}
      </label>
      <select
        id="presentation-mode"
        onChange={(event) => setMode(event.target.value as PresentationMode)}
        value={mode}
      >
        <option value="simple">{nl ? 'Eenvoudig' : 'Simple'}</option>
        <option value="expert">Expert</option>
      </select>
      <label htmlFor="presentation-locale">{nl ? 'Taal' : 'Language'}</label>
      <select
        id="presentation-locale"
        onChange={(event) => setLocale(event.target.value as SupportedLocale)}
        value={locale}
      >
        <option value="en">English</option>
        <option value="nl">Nederlands</option>
      </select>
      <button
        disabled={state === 'saving'}
        onClick={() => void save()}
        type="button"
      >
        {state === 'saving'
          ? nl
            ? 'Opslaan…'
            : 'Saving…'
          : nl
            ? 'Voorkeuren opslaan'
            : 'Save preferences'}
      </button>
      {state === 'failed' ? (
        <p role="alert">
          {nl
            ? 'Je voorkeuren konden niet worden opgeslagen. Probeer opnieuw.'
            : 'Your preferences could not be saved. Please try again.'}
        </p>
      ) : null}
    </section>
  )
}
