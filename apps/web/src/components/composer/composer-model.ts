export type ComposerScalar = null | boolean | number | string
export interface ComposerObject {
  readonly [key: string]: ComposerValue
}

export const composerSteps = [
  ['playbook', 'Playbook'],
  ['repository', 'Repository'],
  ['inputs', 'Task inputs'],
  ['scope', 'Scope'],
  ['autonomy', 'Autonomy'],
  ['validation', 'Validation'],
  ['review', 'Review'],
] as const
export type ComposerValue =
  ComposerScalar | readonly ComposerValue[] | ComposerObject

export interface ComposerInputDefinition {
  readonly key: string
  readonly label: string
  readonly description: string
  readonly type:
    | 'string'
    | 'multiline'
    | 'boolean'
    | 'integer'
    | 'enum'
    | 'multiselect'
    | 'path'
    | 'command'
    | 'string-list'
    | 'key-value-list'
  readonly required: boolean
  readonly sensitive: boolean
  readonly options: readonly string[]
  readonly defaultValue: ComposerValue
}

export interface ComposerPlaybookModel {
  readonly slug: string
  readonly version: string
  readonly digest: string
  readonly title: string
  readonly summary: string
  readonly lifecycle: string
  readonly type: string
  readonly modes: readonly string[]
  readonly defaultMode: string
  readonly autonomyMin: string
  readonly autonomyMax: string
  readonly defaultAutonomy: string
  readonly inputs: readonly ComposerInputDefinition[]
  readonly validationRoles: readonly string[]
  readonly validationChecks: readonly {
    readonly id: string
    readonly description: string
    readonly blocking: boolean
    readonly evidence: string
  }[]
}

export interface ComposerRepositoryOption {
  readonly repositoryId: string
  readonly revisionId: string
  readonly name: string
  readonly revision: number
  readonly digest: string
  readonly protectedPaths: readonly string[]
  readonly excludedPaths: readonly string[]
  readonly isCurrent: boolean
}

export interface CompositionRequestModel {
  readonly playbook: { readonly slug: string; readonly version: string }
  readonly repositoryProfileRevisionId: string | null
  readonly workMode: string
  readonly autonomyLevel: string
  readonly inputs: Readonly<Record<string, ComposerValue>>
  readonly scopeOverrides: {
    readonly includedPaths: readonly string[]
    readonly excludedPaths: readonly string[]
    readonly allowableChangeTypes: readonly string[]
    readonly repositoryWideRead: boolean
  }
  readonly outputFormat: 'prompt'
}

export interface DraftEnvelope {
  readonly id: string
  readonly revision: number
  readonly request: CompositionRequestModel
  readonly lastRenderDigest: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

export interface LintFindingModel {
  readonly ruleId: string
  readonly severity: 'info' | 'warning' | 'error'
  readonly message: string
  readonly source: string
  readonly controlPath: string | null
}

export interface CompositionBlockModel {
  readonly id: string
  readonly heading: string
  readonly markdown: string
}

export interface PreviewModel {
  readonly normalizedInput: Readonly<Record<string, ComposerValue>>
  readonly compatibility: {
    readonly status: 'compatible' | 'warning' | 'incompatible' | 'unknown'
    readonly findings?: readonly { readonly message?: string }[]
    readonly reasons?: readonly string[]
  }
  readonly resolvedPolicies:
    readonly unknown[] | Readonly<Record<string, unknown>>
  readonly resolvedScope: {
    readonly includedPaths: readonly string[]
    readonly excludedPaths: readonly string[]
    readonly protectedPaths: readonly string[]
  }
  readonly blocks: readonly CompositionBlockModel[]
  readonly renderedPrompt: string
  readonly renderDigest: string
  readonly lintFindings: readonly LintFindingModel[]
  readonly exportReadiness: 'ready' | 'warning' | 'blocked'
  readonly provenance: readonly {
    readonly blockId: string
    readonly sources: readonly unknown[]
    readonly controlPath?: string | null
  }[]
}

function record(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {}
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function texts(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function jsonValue(value: unknown): ComposerValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
    return value
  if (Array.isArray(value)) return value.map(jsonValue)
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, jsonValue(child)]),
    )
  return null
}

export function playbookModel(
  slug: string,
  version: string,
  digest: string,
  manifest: Readonly<Record<string, unknown>>,
): ComposerPlaybookModel {
  const metadata = record(manifest.metadata)
  const spec = record(manifest.spec)
  const autonomy = record(spec.autonomy)
  const validation = record(spec.validation)
  return {
    slug,
    version,
    digest,
    title: text(metadata.title, slug),
    summary: text(metadata.summary),
    lifecycle: text(metadata.lifecycle, 'reviewed'),
    type: text(spec.type, 'guided'),
    modes: texts(spec.modes),
    defaultMode: text(spec.defaultMode, 'guided'),
    autonomyMin: text(autonomy.min, 'observe'),
    autonomyMax: text(autonomy.max, 'repair'),
    defaultAutonomy: text(autonomy.default, 'verify'),
    inputs: Array.isArray(spec.inputs)
      ? spec.inputs.map((candidate, index) => {
          const input = record(candidate)
          return {
            key: text(input.key, `input${index + 1}`),
            label: text(input.label, text(input.key, 'Input')),
            description: text(input.description),
            type: text(input.type, 'string') as ComposerInputDefinition['type'],
            required: input.required === true,
            sensitive: input.sensitive === true,
            options: texts(input.options),
            defaultValue: jsonValue(input.default),
          }
        })
      : [],
    validationRoles: texts(validation.commandRoles),
    validationChecks: Array.isArray(validation.checks)
      ? validation.checks.map((candidate, index) => {
          const check = record(candidate)
          return {
            id: text(check.id, `check-${index + 1}`),
            description: text(check.description, 'Required validation check'),
            blocking: check.blocking === true,
            evidence: text(check.evidence, 'Evidence required'),
          }
        })
      : [],
  }
}

export function initialInputs(
  playbook: ComposerPlaybookModel,
): Readonly<Record<string, ComposerValue>> {
  return Object.fromEntries(
    playbook.inputs.map((input) => [input.key, input.defaultValue]),
  )
}

export function hasUsableInputValue(value: ComposerValue | undefined): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value).length > 0
  return true
}

export function simpleInputCopy(
  definition: ComposerInputDefinition,
  locale: 'en' | 'nl' = 'en',
): Pick<ComposerInputDefinition, 'label' | 'description'> {
  const nl = locale === 'nl'
  if (definition.key === 'targetFlows') {
    return {
      label: nl
        ? 'Welke onderdelen verdienen de meeste aandacht?'
        : 'Which parts should get the closest look?',
      description: nl
        ? 'Beschrijf specifieke schermen of trajecten. De belangrijkste gebruikstrajecten zijn al geselecteerd als je dit niet wijzigt.'
        : 'Describe any specific screens or journeys. The main user journeys are already selected when you leave this unchanged.',
    }
  }
  if (definition.key === 'supportedViewports') {
    return {
      label: nl
        ? 'Welke schermgroottes zijn belangrijk?'
        : 'Which screen sizes matter?',
      description: nl
        ? 'Telefoon, laptop en desktop worden automatisch geselecteerd.'
        : 'Phone, laptop and desktop are selected automatically.',
    }
  }
  return { label: definition.label, description: definition.description }
}

export function simpleInputMessage(
  message: string,
  definitions: readonly ComposerInputDefinition[],
  locale: 'en' | 'nl' = 'en',
): string {
  let friendly = message
  for (const definition of definitions) {
    const copy = simpleInputCopy(definition, locale)
    friendly = friendly.replaceAll(definition.key, copy.label)
  }
  friendly = friendly
    .replace(
      /does not match type string-list/giu,
      locale === 'nl'
        ? 'heeft minstens één item nodig'
        : 'needs at least one item',
    )
    .replace(
      /does not match type multiselect/giu,
      locale === 'nl'
        ? 'heeft een geldige selectie nodig'
        : 'needs a valid selection',
    )
    .replace(
      /does not match type [a-z-]+/giu,
      locale === 'nl' ? 'heeft een ongeldige waarde' : 'has an invalid value',
    )
  return friendly
}

export function simpleReviewValue(
  value: ComposerValue,
  locale: 'en' | 'nl' = 'en',
): string {
  if (Array.isArray(value)) {
    return value
      .map((item) =>
        item !== null && typeof item === 'object'
          ? JSON.stringify(item)
          : String(item),
      )
      .join('; ')
  }
  if (value !== null && typeof value === 'object') return JSON.stringify(value)
  if (typeof value === 'boolean')
    return value
      ? locale === 'nl'
        ? 'Ja'
        : 'Yes'
      : locale === 'nl'
        ? 'Nee'
        : 'No'
  return value === null ? '' : String(value)
}

export function splitLines(value: string): readonly string[] {
  return [
    ...new Set(
      value
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ]
}

export function splitSlugs(value: string): readonly string[] {
  return [
    ...new Set(
      value
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((item) => item.trim().toLowerCase())
        .filter((item) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(item)),
    ),
  ]
}

export function inputControlId(controlPath: string | null): string | null {
  if (!controlPath) return null
  const input = /^inputs\.([A-Za-z][A-Za-z0-9]*)$/u.exec(controlPath)
  if (input) return `composer-input-${input[1]}`
  if (controlPath === 'repositoryProfileRevisionId')
    return 'composer-repository'
  if (controlPath === 'workMode') return 'composer-work-mode'
  if (controlPath === 'autonomyLevel') return 'composer-autonomy'
  if (controlPath === 'scopeOverrides.allowableChangeTypes')
    return 'composer-scope-change-types'
  if (controlPath.startsWith('scopeOverrides')) return 'composer-scope-included'
  return null
}

export function draftEtag(revision: number): string {
  return `"draft:${revision}"`
}

export function idempotencyKey(draftId: string, renderDigest: string): string {
  return `draft-${draftId}-render-${renderDigest}`.slice(0, 255)
}

export function errorMessages(value: unknown): readonly string[] {
  const envelope = record(value)
  const error = record(envelope.error)
  const details = Array.isArray(error.details) ? error.details : []
  const messages = details
    .map((detail) => text(record(detail).message))
    .filter(Boolean)
  const summary = text(error.message)
  return messages.length > 0 ? messages : summary ? [summary] : []
}
