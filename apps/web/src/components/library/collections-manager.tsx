'use client'

import Link from 'next/link'
import { type FormEvent, useState } from 'react'

import type { SupportedLocale } from '../presentation/presentation-model'

interface CollectionView {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly itemCount: number
  readonly playbookIds: readonly string[]
  readonly createdAt: string
  readonly updatedAt: string
}

interface CollectionPlaybook {
  readonly id: string
  readonly slug: string
  readonly title: string
  readonly summary: string
  readonly lifecycle: string
  readonly source: string
  readonly favorite: boolean
}

function responseMessage(
  response: Response,
  fallback: string,
): Promise<string> {
  return response
    .json()
    .then((value: unknown) => {
      if (
        value !== null &&
        typeof value === 'object' &&
        'error' in value &&
        value.error !== null &&
        typeof value.error === 'object' &&
        'message' in value.error &&
        typeof value.error.message === 'string'
      ) {
        return value.error.message
      }
      return fallback
    })
    .catch(() => fallback)
}

export function CollectionsManager({
  initialCollections,
  playbooks,
  locale = 'en',
}: {
  readonly initialCollections: readonly CollectionView[]
  readonly playbooks: readonly CollectionPlaybook[]
  readonly locale?: SupportedLocale
}) {
  const nl = locale === 'nl'
  const [collections, setCollections] = useState(initialCollections)
  const [busyTarget, setBusyTarget] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [failure, setFailure] = useState('')

  async function createCollection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setBusyTarget('create')
    setStatus('')
    setFailure('')
    try {
      const response = await fetch('/api/v1/collections', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: data.get('name'),
          description: data.get('description'),
        }),
      })
      if (!response.ok) {
        throw new Error(
          await responseMessage(
            response,
            nl
              ? 'De verzameling kon niet worden gemaakt.'
              : 'Collection could not be created.',
          ),
        )
      }
      const created = (await response.json()) as CollectionView
      setCollections((current) =>
        [...current, created].sort((left, right) =>
          left.name.localeCompare(right.name, locale),
        ),
      )
      form.reset()
      setStatus(nl ? `${created.name} is gemaakt.` : `${created.name} created.`)
    } catch (error) {
      setFailure(
        error instanceof Error
          ? error.message
          : nl
            ? 'De verzameling kon niet worden gemaakt.'
            : 'Collection could not be created.',
      )
    } finally {
      setBusyTarget(null)
    }
  }

  async function setMembership(
    collectionId: string,
    playbookId: string,
    included: boolean,
  ) {
    const target = `${collectionId}:${playbookId}`
    const previous = collections
    setBusyTarget(target)
    setStatus('')
    setFailure('')
    setCollections((current) =>
      current.map((collection) => {
        if (collection.id !== collectionId) return collection
        const nextIds = included
          ? [...new Set([...collection.playbookIds, playbookId])]
          : collection.playbookIds.filter((id) => id !== playbookId)
        return {
          ...collection,
          playbookIds: nextIds,
          itemCount: nextIds.length,
        }
      }),
    )
    try {
      const response = await fetch(
        `/api/v1/collections/${encodeURIComponent(collectionId)}/playbooks/${encodeURIComponent(playbookId)}`,
        { method: included ? 'PUT' : 'DELETE' },
      )
      if (!response.ok) {
        throw new Error(
          await responseMessage(
            response,
            nl
              ? 'De verzameling kon niet worden bijgewerkt.'
              : 'Collection could not be updated.',
          ),
        )
      }
      const playbook = playbooks.find((item) => item.id === playbookId)
      setStatus(
        nl
          ? `${playbook?.title ?? 'Taak'} is ${included ? 'aan de verzameling toegevoegd' : 'uit de verzameling verwijderd'}.`
          : `${playbook?.title ?? 'Playbook'} ${included ? 'added to' : 'removed from'} collection.`,
      )
    } catch (error) {
      setCollections(previous)
      setFailure(
        error instanceof Error
          ? error.message
          : nl
            ? 'De verzameling kon niet worden bijgewerkt.'
            : 'Collection could not be updated.',
      )
    } finally {
      setBusyTarget(null)
    }
  }

  return (
    <div className="drb-collections-layout">
      <section
        className="drb-collection-create"
        aria-labelledby="new-collection-heading"
      >
        <p className="drb-eyebrow">{nl ? 'Nieuwe groep' : 'New group'}</p>
        <h2 id="new-collection-heading">
          {nl ? 'Verzameling maken' : 'Create a collection'}
        </h2>
        <form onSubmit={createCollection}>
          <label htmlFor="collection-name">{nl ? 'Naam' : 'Name'}</label>
          <input
            id="collection-name"
            name="name"
            required
            minLength={1}
            maxLength={80}
            autoComplete="off"
          />
          <label htmlFor="collection-description">
            {nl ? 'Beschrijving' : 'Description'}
          </label>
          <textarea
            id="collection-description"
            name="description"
            rows={3}
            maxLength={500}
          />
          <button type="submit" disabled={busyTarget === 'create'}>
            {busyTarget === 'create'
              ? nl
                ? 'Bezig met maken…'
                : 'Creating…'
              : nl
                ? 'Verzameling maken'
                : 'Create collection'}
          </button>
        </form>
      </section>

      <section
        className="drb-collection-list"
        aria-labelledby="collections-heading"
      >
        <div className="drb-results-heading">
          <p className="drb-eyebrow">
            {nl ? 'Jouw indeling' : 'Your organization'}
          </p>
          <h2 id="collections-heading">
            {collections.length}{' '}
            {nl
              ? collections.length === 1
                ? 'verzameling'
                : 'verzamelingen'
              : collections.length === 1
                ? 'collection'
                : 'collections'}
          </h2>
        </div>
        <p className="drb-visually-hidden" aria-live="polite">
          {status}
        </p>
        {failure ? (
          <p className="drb-state drb-state--warning" role="alert">
            {failure}
          </p>
        ) : null}
        {collections.length === 0 ? (
          <div className="drb-state drb-state--empty">
            <h3>{nl ? 'Nog geen verzamelingen.' : 'No collections yet.'}</h3>
            <p>
              {nl
                ? 'Maak een verzameling en kies daarna welke beschikbare taken je toevoegt.'
                : 'Create a named set, then choose accessible playbooks to include.'}
            </p>
          </div>
        ) : (
          collections.map((collection) => (
            <details className="drb-collection" key={collection.id} open>
              <summary>
                <span>
                  <strong>{collection.name}</strong>
                  <small>
                    {collection.itemCount}{' '}
                    {nl
                      ? collection.itemCount === 1
                        ? 'taak'
                        : 'taken'
                      : collection.itemCount === 1
                        ? 'playbook'
                        : 'playbooks'}
                  </small>
                </span>
                {collection.description ? (
                  <span>{collection.description}</span>
                ) : null}
              </summary>
              <fieldset>
                <legend>
                  {nl
                    ? `Taken in ${collection.name}`
                    : `Playbooks in ${collection.name}`}
                </legend>
                <p>
                  {nl
                    ? 'Een taak selecteren wijzigt alleen je persoonlijke indeling.'
                    : 'Selecting a playbook changes organization only.'}
                </p>
                <div className="drb-collection-playbooks">
                  {playbooks.map((playbook) => {
                    const target = `${collection.id}:${playbook.id}`
                    const included = collection.playbookIds.includes(
                      playbook.id,
                    )
                    return (
                      <label key={playbook.id}>
                        <input
                          type="checkbox"
                          checked={included}
                          disabled={busyTarget === target}
                          onChange={(event) =>
                            setMembership(
                              collection.id,
                              playbook.id,
                              event.currentTarget.checked,
                            )
                          }
                        />
                        <span>
                          <strong>{playbook.title}</strong>
                          <small>{playbook.summary}</small>
                          <span className="drb-collection-playbook-meta">
                            {playbook.lifecycle.replace('-', ' ')} ·{' '}
                            {playbook.source.replace('_', ' ')}
                            {playbook.favorite
                              ? nl
                                ? ' · Bewaarde favoriet'
                                : ' · Saved favorite'
                              : ''}
                          </span>
                        </span>
                        <Link href={`/library/${playbook.slug}`}>
                          {nl ? 'Bekijken' : 'View'}
                        </Link>
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            </details>
          ))
        )}
      </section>
    </div>
  )
}
