'use client'

import { PlaybookCard, PlaybookDenseRow } from '@devrunbook/ui'
import { useState } from 'react'

export interface LibraryResultItem {
  readonly id: string
  readonly slug: string
  readonly title: string
  readonly summary: string
  readonly category: string
  readonly type: string
  readonly riskTier: 'low' | 'moderate' | 'high' | 'critical'
  readonly autonomyMin: string
  readonly autonomyMax: string
  readonly defaultAutonomy: string
  readonly tags: readonly string[]
  readonly lifecycle:
    'draft' | 'reviewed' | 'validated' | 'battle-tested' | 'deprecated'
  readonly source: 'built_in' | 'private' | 'imported'
  readonly currentVersion: string
  readonly publishedAt: string
  readonly favorite: boolean
  readonly matchReasons: readonly string[]
}

const reasonLabels: Readonly<Record<string, string>> = {
  title: 'Title',
  summary: 'Summary',
  category: 'Category',
  tag: 'Tag',
  problem: 'Problem statement',
  outcome: 'Expected outcome',
  stack: 'Supported stack',
  'indexed-content': 'Indexed package content',
}

export function LibraryResults({
  initialItems,
  view,
  locale,
}: {
  readonly initialItems: readonly LibraryResultItem[]
  readonly view: 'card' | 'dense'
  readonly locale: 'en' | 'nl'
}) {
  const [items, setItems] = useState(initialItems)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [visibleCount, setVisibleCount] = useState(8)
  const isDutch = locale === 'nl'
  const labels = isDutch ? dutchLabels : undefined

  async function setFavorite(playbookId: string, favorite: boolean) {
    const previous = items
    setBusyId(playbookId)
    setMessage('')
    setItems((current) =>
      current.map((item) =>
        item.id === playbookId ? { ...item, favorite } : item,
      ),
    )
    try {
      const response = await fetch(`/api/v1/favorites/${playbookId}`, {
        method: favorite ? 'PUT' : 'DELETE',
        headers: { 'content-type': 'application/json' },
      })
      if (!response.ok) throw new Error('favorite request failed')
      setMessage(
        favorite
          ? isDutch
            ? 'Taak opgeslagen.'
            : 'Playbook saved.'
          : isDutch
            ? 'Taak verwijderd uit opgeslagen.'
            : 'Playbook removed from saved.',
      )
    } catch {
      setItems(previous)
      setMessage(
        isDutch
          ? 'De opgeslagen status kon niet worden aangepast. Je vorige keuze is hersteld.'
          : 'The saved state could not be changed. Your prior choice was restored.',
      )
    } finally {
      setBusyId(null)
    }
  }

  return (
    <>
      <p className="drb-visually-hidden" aria-live="polite">
        {message}
      </p>
      <div
        className={view === 'card' ? 'drb-library-grid' : 'drb-library-dense'}
        data-view={view}
      >
        {items.slice(0, visibleCount).map((item) => {
          const common = {
            id: item.id,
            slug: item.slug,
            title: item.title,
            outcome: item.summary,
            category: item.category,
            type: item.type,
            riskTier: item.riskTier,
            autonomyMinimum: item.autonomyMin,
            autonomyMaximum: item.autonomyMax,
            defaultAutonomy: item.defaultAutonomy,
            tags: item.tags,
            lifecycle: item.lifecycle,
            source: item.source,
            version: item.currentVersion,
            updatedAt: item.publishedAt.slice(0, 10),
            favorite: item.favorite,
            favoriteBusy: busyId === item.id,
            matchReasons: item.matchReasons.map(
              (reason) => reasonLabels[reason] ?? reason,
            ),
            detailHref: `/library/${item.slug}`,
            composeHref: `/composer/new?playbook=${encodeURIComponent(item.slug)}&version=${encodeURIComponent(item.currentVersion)}`,
            onFavoriteChange: (favorite: boolean) =>
              setFavorite(item.id, favorite),
            ...(labels ? { labels } : {}),
          } as const
          return view === 'card' ? (
            <PlaybookCard key={item.id} {...common} />
          ) : (
            <PlaybookDenseRow key={item.id} {...common} />
          )
        })}
      </div>
      {visibleCount < items.length ? (
        <div className="drb-library-more">
          <button
            className="drb-link-button drb-link-button--secondary"
            type="button"
            onClick={() => setVisibleCount((count) => count + 8)}
          >
            {isDutch
              ? `Meer tonen (${items.length - visibleCount} resterend)`
              : `Show more (${items.length - visibleCount} remaining)`}
          </button>
        </div>
      ) : null}
    </>
  )
}

const dutchLabels = {
  save: 'Bewaren',
  saved: 'Bewaard',
  addFavorite: (title: string) => `${title} bewaren`,
  removeFavorite: (title: string) => `${title} uit bewaard verwijderen`,
  defaultAutonomy: 'Standaard werkwijze',
  supportedRange: 'Ondersteund bereik',
  rangeConnector: 'tot',
  supportedTags: 'Ondersteunde labels',
  whyMatch: 'Waarom dit past',
  version: 'Versie',
  autonomy: 'Werkwijze',
  updated: 'Bijgewerkt',
  status: 'Taakstatus',
  matches: 'Komt overeen op',
  review: 'Bekijken',
  compose: 'Gebruiken',
} as const
