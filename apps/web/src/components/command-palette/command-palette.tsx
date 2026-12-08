'use client'

import { Command, Search, X } from 'lucide-react'
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'

import type { SupportedLocale } from '../presentation/presentation-model'
import { filterCommands, type CommandPaletteItem } from './command-model'

export interface CommandPaletteProps {
  readonly commands: readonly CommandPaletteItem[]
  readonly className?: string
  readonly triggerLabel?: string
  readonly placeholder?: string
  readonly locale?: SupportedLocale
}

export function CommandPalette({
  commands,
  className,
  triggerLabel,
  placeholder,
  locale = 'en',
}: CommandPaletteProps) {
  const nl = locale === 'nl'
  const resolvedTriggerLabel =
    triggerLabel ?? (nl ? 'Zoeken en navigeren' : 'Search and navigate')
  const resolvedPlaceholder =
    placeholder ??
    (nl ? 'Zoek een pagina of taaktype' : 'Search pages and task types')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const restoreFocusRef = useRef<HTMLElement | null>(null)
  const titleId = useId()
  const descriptionId = useId()
  const listId = useId()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const results = useMemo(
    () => filterCommands(commands, query),
    [commands, query],
  )

  function open() {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    setQuery('')
    setActiveIndex(0)
    dialog.showModal()
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }

  function close() {
    dialogRef.current?.close()
  }

  function restoreFocus() {
    restoreFocusRef.current?.focus()
    restoreFocusRef.current = null
  }

  function run(command: CommandPaletteItem | undefined) {
    if (!command) return
    close()
    command.onSelect?.()
    if (command.href) window.location.assign(command.href)
  }

  useEffect(() => {
    function onGlobalKeyDown(event: globalThis.KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (dialogRef.current?.open) close()
        else open()
      }
    }
    window.addEventListener('keydown', onGlobalKeyDown)
    return () => window.removeEventListener('keydown', onGlobalKeyDown)
  })

  useEffect(() => {
    setActiveIndex((current) => Math.min(current, results.length - 1))
  }, [results.length])

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (results.length === 0) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((current) => (current + 1) % results.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex(
        (current) => (current - 1 + results.length) % results.length,
      )
    } else if (event.key === 'Enter') {
      event.preventDefault()
      run(results[Math.max(activeIndex, 0)])
    }
  }

  return (
    <div
      className={['drb-command-palette', className].filter(Boolean).join(' ')}
    >
      <button
        type="button"
        className="drb-command-palette__trigger"
        aria-label={resolvedTriggerLabel}
        aria-haspopup="dialog"
        onClick={open}
      >
        <Command aria-hidden="true" size={16} />
        <span>{resolvedTriggerLabel}</span>
        <kbd aria-hidden="true">Ctrl K</kbd>
      </button>

      <dialog
        ref={dialogRef}
        className="drb-command-palette__dialog"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onClose={restoreFocus}
        onCancel={() => setQuery('')}
      >
        <header className="drb-command-palette__header">
          <div>
            <h2 id={titleId}>
              {nl ? 'Zoeken en navigeren' : 'Search and navigate'}
            </h2>
            <p id={descriptionId} className="drb-visually-hidden">
              {nl
                ? 'Zoek beschikbare pagina’s en taaktypes. Gebruik de pijltjestoetsen om te kiezen en Enter om te openen.'
                : 'Search available pages and task types. Use the arrow keys to choose and Enter to open.'}
            </p>
          </div>
          <button
            type="button"
            className="drb-command-palette__close"
            aria-label={nl ? 'Zoeken sluiten' : 'Close search'}
            onClick={close}
          >
            <X aria-hidden="true" size={18} />
          </button>
        </header>

        <div className="drb-command-palette__search">
          <Search aria-hidden="true" size={18} />
          <input
            ref={inputRef}
            type="search"
            value={query}
            placeholder={resolvedPlaceholder}
            role="combobox"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded="true"
            aria-activedescendant={
              activeIndex >= 0 && results[activeIndex]
                ? `${listId}-${results[activeIndex].id}`
                : undefined
            }
            onChange={(event) => {
              setQuery(event.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={onInputKeyDown}
          />
        </div>

        <ul
          className="drb-command-palette__results"
          id={listId}
          role="listbox"
          aria-label={nl ? 'Beschikbare resultaten' : 'Available results'}
        >
          {results.map((command, index) => (
            <li
              key={command.id}
              id={`${listId}-${command.id}`}
              className="drb-command-palette__result"
              role="option"
              aria-selected={index === activeIndex}
              onPointerMove={() => setActiveIndex(index)}
              onClick={() => run(command)}
            >
              <span>{command.label}</span>
              {command.description ? (
                <small>{command.description}</small>
              ) : null}
            </li>
          ))}
        </ul>

        {results.length === 0 ? (
          <p className="drb-command-palette__empty" role="status">
            {nl
              ? 'Geen resultaat. Probeer een paginanaam of taaktype.'
              : 'No result. Try a page name or task type.'}
          </p>
        ) : null}
      </dialog>
    </div>
  )
}

export type { CommandPaletteItem } from './command-model'
