'use client'

import type { SupportedLocale } from './presentation-model'
import { useState } from 'react'

export function PublicLocaleControl({
  locale,
}: {
  readonly locale: SupportedLocale
}) {
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)

  async function choose(nextLocale: SupportedLocale) {
    if (saving || nextLocale === locale) return
    setSaving(true)
    setFailed(false)
    try {
      const response = await fetch('/api/v1/presentation/locale', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ locale: nextLocale }),
      })
      if (!response.ok) throw new Error('locale_preference_failed')
      window.location.reload()
    } catch {
      setSaving(false)
      setFailed(true)
    }
  }

  return (
    <div
      role="group"
      aria-label={locale === 'nl' ? 'Taal kiezen' : 'Choose language'}
      className="inline-flex min-h-11 items-center rounded-full border border-white/15 bg-black/20 p-1"
    >
      {(['nl', 'en'] as const).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={locale === option}
          disabled={saving}
          onClick={() => choose(option)}
          className={`min-h-9 min-w-10 rounded-full px-2 text-xs font-semibold uppercase tracking-wide transition ${
            locale === option
              ? 'bg-lime-300 text-black'
              : 'text-white/72 hover:bg-white/8 hover:text-white'
          }`}
        >
          {option}
        </button>
      ))}
      {failed ? (
        <span className="sr-only" role="alert">
          {locale === 'nl'
            ? 'De taal kon niet worden gewijzigd. Probeer opnieuw.'
            : 'The language could not be changed. Please try again.'}
        </span>
      ) : null}
    </div>
  )
}
