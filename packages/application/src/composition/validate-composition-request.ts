import type { CanonicalPromptRequest } from '@devrunbook/composer'
import { DomainError, type AutonomyLevel } from '@devrunbook/domain'
import { isDeepStrictEqual } from 'node:util'

import type { GeneratedRunSnapshots } from '../generated-runs/create-generated-run'

const autonomyOrder: readonly AutonomyLevel[] = [
  'observe',
  'diagnose',
  'plan',
  'implement',
  'verify',
  'repair',
]

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function inputIssue(
  definition: NonNullable<
    CanonicalPromptRequest['specification']['inputs']
  >[number],
  value: unknown,
): string | null {
  const path = `inputs.${definition.key}`
  if (value === undefined || value === null) {
    return definition.required ? `${path} is required` : null
  }

  if (
    ['string', 'multiline', 'path', 'command', 'enum'].includes(definition.type)
  ) {
    if (typeof value !== 'string') return `${path} must be a string`
    if (definition.required && value.trim().length === 0)
      return `${path} must not be empty`
    if (
      definition.minLength !== undefined &&
      value.length < definition.minLength
    )
      return `${path} must contain at least ${definition.minLength} characters`
    if (
      definition.maxLength !== undefined &&
      value.length > definition.maxLength
    )
      return `${path} must contain at most ${definition.maxLength} characters`
    if (definition.type === 'enum' && !definition.options?.includes(value))
      return `${path} must be one of the declared options`
    return null
  }

  if (definition.type === 'boolean')
    return typeof value === 'boolean' ? null : `${path} must be a boolean`

  if (definition.type === 'integer') {
    if (!Number.isInteger(value)) return `${path} must be an integer`
    if (
      definition.minimum !== undefined &&
      (value as number) < definition.minimum
    )
      return `${path} must be at least ${definition.minimum}`
    if (
      definition.maximum !== undefined &&
      (value as number) > definition.maximum
    )
      return `${path} must be at most ${definition.maximum}`
    return null
  }

  if (!Array.isArray(value)) return `${path} must be an array`
  if (definition.required && value.length === 0)
    return `${path} must contain at least one item`
  if (definition.type === 'string-list' || definition.type === 'multiselect') {
    if (!isStringArray(value)) return `${path} must contain only strings`
    if (
      definition.type === 'multiselect' &&
      value.some((item) => !definition.options?.includes(item))
    )
      return `${path} contains an undeclared option`
  }
  if (
    definition.type === 'key-value-list' &&
    value.some(
      (item) =>
        item === null ||
        typeof item !== 'object' ||
        Array.isArray(item) ||
        Object.values(item).some((child) => typeof child !== 'string'),
    )
  )
    return `${path} must contain string key-value objects`
  return null
}

export function validateCompositionRequest(
  prompt: CanonicalPromptRequest,
  snapshots: GeneratedRunSnapshots,
): void {
  const issues: string[] = []
  const specification = prompt.specification

  if (specification.modes && !specification.modes.includes(prompt.workMode))
    issues.push('workMode is not supported by this playbook')

  if (specification.autonomy) {
    const selected = autonomyOrder.indexOf(prompt.autonomyLevel)
    const minimum = autonomyOrder.indexOf(specification.autonomy.min)
    const maximum = autonomyOrder.indexOf(specification.autonomy.max)
    if (selected < minimum || selected > maximum)
      issues.push('autonomyLevel is outside the playbook autonomy range')
  }

  if (
    specification.compatibility?.repositoryRequired &&
    !prompt.repositoryProfile
  )
    issues.push('repositoryProfile is required by this playbook')

  const declaredInputs = new Set(
    specification.inputs?.map((definition) => definition.key) ?? [],
  )
  for (const definition of specification.inputs ?? []) {
    const issue = inputIssue(definition, prompt.inputs[definition.key])
    if (issue) issues.push(issue)
  }
  for (const key of Object.keys(prompt.inputs)) {
    if (specification.inputs && !declaredInputs.has(key))
      issues.push(`inputs.${key} is not declared by this playbook`)
  }

  if (!isDeepStrictEqual(prompt.inputs, snapshots.normalizedInput))
    issues.push('snapshots.normalizedInput must match the composed inputs')
  if (snapshots.policy.autonomyLevel !== prompt.autonomyLevel)
    issues.push(
      'snapshots.policy.autonomyLevel must match the composed autonomy level',
    )

  if (issues.length > 0) {
    throw new DomainError(
      'composition_input_invalid',
      'Composition input is invalid',
      { issues },
    )
  }
}
