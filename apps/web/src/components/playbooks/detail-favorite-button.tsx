'use client'

import { useState } from 'react'

export function DetailFavoriteButton({
  playbookId,
  title,
  initialFavorite,
  locale = 'en',
}: {
  readonly playbookId: string
  readonly title: string
  readonly initialFavorite: boolean
  readonly locale?: 'en' | 'nl'
}) {
  const nl = locale === 'nl'
  const [favorite, setFavorite] = useState(initialFavorite)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function toggle() {
    const next = !favorite
    setFavorite(next)
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(`/api/v1/favorites/${playbookId}`, {
        method: next ? 'PUT' : 'DELETE',
        headers: { 'content-type': 'application/json' },
      })
      if (!response.ok) throw new Error('favorite request failed')
      setMessage(
        next
          ? nl
            ? 'Taak bewaard.'
            : 'Playbook saved.'
          : nl
            ? 'Taak verwijderd uit bewaarde taken.'
            : 'Playbook removed from saved.',
      )
    } catch {
      setFavorite(!next)
      setMessage(
        nl
          ? 'De bewaarde status kon niet worden gewijzigd. Je vorige keuze is hersteld.'
          : 'The saved state could not be changed. Your prior choice was restored.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className="drb-link-button drb-link-button--secondary"
        aria-label={
          nl
            ? `${title} ${favorite ? 'uit bewaarde taken verwijderen' : 'bewaren'}`
            : `${favorite ? 'Remove' : 'Add'} ${title} ${favorite ? 'from' : 'to'} favorites`
        }
        aria-pressed={favorite}
        aria-busy={busy || undefined}
        disabled={busy}
        onClick={toggle}
      >
        {favorite
          ? nl
            ? 'Bewaard'
            : 'Saved'
          : nl
            ? 'Taak bewaren'
            : 'Save playbook'}
      </button>
      <span className="drb-visually-hidden" aria-live="polite">
        {message}
      </span>
    </>
  )
}
