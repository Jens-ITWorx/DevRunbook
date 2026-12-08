'use client'

import type { ChangeEvent } from 'react'

import {
  simpleInputCopy,
  splitLines,
  type ComposerInputDefinition,
  type ComposerValue,
} from './composer-model'
import styles from './composer-workspace.module.css'
import type { SupportedLocale } from '../presentation/presentation-model'

interface ComposerInputControlProps {
  readonly definition: ComposerInputDefinition
  readonly value: ComposerValue | undefined
  readonly onChange: (value: ComposerValue) => void
  readonly simple?: boolean
  readonly locale?: SupportedLocale
}

function stringValue(value: ComposerValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

export function ComposerInputControl({
  definition,
  value,
  onChange,
  simple = false,
  locale = 'en',
}: ComposerInputControlProps) {
  const nl = locale === 'nl'
  const presentedDefinition = simple
    ? { ...definition, ...simpleInputCopy(definition, locale) }
    : definition
  const id = `composer-input-${definition.key}`
  const descriptionId = `${id}-description`
  if (definition.sensitive) {
    return (
      <div className={styles.inputGroup} id={id}>
        <strong>{presentedDefinition.label}</strong>
        <p id={descriptionId}>
          {nl
            ? 'Gevoelige waarden worden bewust niet aanvaard of opgeslagen. Geef alleen een verklaring zonder geheimen wanneer het taakpakket dit toestaat.'
            : 'Sensitive values are intentionally not accepted or stored. Provide only a non-secret availability statement when the playbook permits it.'}
        </p>
      </div>
    )
  }
  if (definition.type === 'boolean') {
    return (
      <div className={styles.inputGroup}>
        <label className={styles.checkbox} htmlFor={id}>
          <input
            aria-describedby={descriptionId}
            checked={value === true}
            id={id}
            onChange={(event) => onChange(event.target.checked)}
            type="checkbox"
          />
          <span>
            <strong>{presentedDefinition.label}</strong>
            {definition.required ? (nl ? ' · verplicht' : ' · required') : ''}
          </span>
        </label>
        <p id={descriptionId}>{presentedDefinition.description}</p>
      </div>
    )
  }

  const common = {
    'aria-describedby': descriptionId,
    id,
    name: definition.key,
    required: definition.required,
  } as const
  let control
  if (definition.type === 'enum') {
    control = (
      <select
        {...common}
        onChange={(event) => onChange(event.target.value)}
        value={stringValue(value)}
      >
        <option value="">{nl ? 'Kies een optie' : 'Select an option'}</option>
        {definition.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    )
  } else if (definition.type === 'multiselect') {
    const selected = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : []
    control = (
      <select
        {...common}
        multiple
        onChange={(event: ChangeEvent<HTMLSelectElement>) =>
          onChange(
            [...event.target.selectedOptions].map((option) => option.value),
          )
        }
        value={[...selected]}
      >
        {definition.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    )
  } else if (definition.type === 'integer') {
    control = (
      <input
        {...common}
        onChange={(event) =>
          onChange(
            event.target.value === '' ? null : Number(event.target.value),
          )
        }
        type="number"
        value={typeof value === 'number' ? value : ''}
      />
    )
  } else if (
    definition.type === 'string-list' ||
    definition.type === 'key-value-list'
  ) {
    const lines = Array.isArray(value)
      ? value.map((item) =>
          typeof item === 'string'
            ? item
            : Object.entries(item as Readonly<Record<string, ComposerValue>>)
                .map(([key, child]) => `${key}=${String(child)}`)
                .join(', '),
        )
      : []
    control = (
      <textarea
        {...common}
        onChange={(event) => {
          const items = splitLines(event.target.value)
          onChange(
            definition.type === 'key-value-list'
              ? items.map((line) => {
                  const [key, ...rest] = line.split('=')
                  return key && rest.length > 0
                    ? { [key.trim()]: rest.join('=').trim() }
                    : { value: line }
                })
              : items,
          )
        }}
        placeholder={
          simple
            ? nl
              ? 'Voeg één of meer items toe, elk op een nieuwe regel'
              : 'Add one or more items, each on a new line'
            : definition.type === 'key-value-list'
              ? nl
                ? 'Eén sleutel=waarde-paar per regel'
                : 'One key=value pair per line'
              : nl
                ? 'Eén item per regel'
                : 'One item per line'
        }
        rows={5}
        value={lines.join('\n')}
      />
    )
  } else if (definition.type === 'multiline') {
    control = (
      <textarea
        {...common}
        onChange={(event) => onChange(event.target.value)}
        rows={7}
        value={stringValue(value)}
      />
    )
  } else {
    control = (
      <input
        {...common}
        onChange={(event) => onChange(event.target.value)}
        spellCheck={definition.type === 'command' ? false : undefined}
        type="text"
        value={stringValue(value)}
      />
    )
  }

  return (
    <div className={styles.inputGroup}>
      <label htmlFor={id}>
        {presentedDefinition.label}
        {definition.required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {control}
      <p id={descriptionId}>{presentedDefinition.description}</p>
    </div>
  )
}
