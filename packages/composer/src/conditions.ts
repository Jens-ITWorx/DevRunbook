export type TriState = 'true' | 'false' | 'unknown'

export interface FactCondition {
  readonly fact: {
    readonly path: string
    readonly operator:
      | 'exists'
      | 'truthy'
      | 'falsy'
      | 'eq'
      | 'neq'
      | 'in'
      | 'not-in'
      | 'contains'
      | 'gt'
      | 'gte'
      | 'lt'
      | 'lte'
    readonly value?: unknown
  }
}

export type Condition =
  | FactCondition
  | { readonly all: readonly Condition[] }
  | { readonly any: readonly Condition[] }
  | { readonly not: Condition }

export interface ConditionFacts {
  readonly inputs: Readonly<Record<string, unknown>>
  readonly repository: Readonly<Record<string, unknown>>
  readonly composition: Readonly<Record<string, unknown>>
  readonly platform: Readonly<Record<string, unknown>>
}

export interface FactAccess {
  readonly path: string
  readonly found: boolean
  readonly valueType: string
  readonly result: TriState
}

export interface ConditionEvaluation {
  readonly value: TriState
  readonly accesses: readonly FactAccess[]
}

export type ConditionPurpose =
  | 'blocking-guardrail'
  | 'incompatible-condition'
  | 'required-workflow'
  | 'optional-workflow'
  | 'input-visibility'
  | 'export-critical'
  | 'export-advisory'

export interface ConditionOutcome extends ConditionEvaluation {
  readonly applies: boolean
  readonly blocksExport: boolean
  readonly warning: string | null
}

const allowedPath =
  /^(inputs|repository|composition|platform)(?:\.[A-Za-z][A-Za-z0-9_-]*)+$/u
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype'])

function valueType(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

function lookup(
  facts: ConditionFacts,
  path: string,
): { readonly found: boolean; readonly value: unknown } {
  if (path.length > 240 || !allowedPath.test(path))
    return { found: false, value: undefined }
  const [root, ...segments] = path.split('.')
  let value: unknown = facts[root as keyof ConditionFacts]
  for (const segment of segments) {
    if (
      forbiddenKeys.has(segment) ||
      value === null ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      !Object.prototype.hasOwnProperty.call(value, segment)
    ) {
      return { found: false, value: undefined }
    }
    value = (value as Readonly<Record<string, unknown>>)[segment]
  }
  return { found: true, value }
}

function jsonEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((value, index) => jsonEqual(value, right[index]))
    )
  }
  if (
    left !== null &&
    right !== null &&
    typeof left === 'object' &&
    typeof right === 'object' &&
    !Array.isArray(left) &&
    !Array.isArray(right)
  ) {
    const leftEntries = Object.entries(left)
    const rightRecord = right as Readonly<Record<string, unknown>>
    return (
      leftEntries.length === Object.keys(rightRecord).length &&
      leftEntries.every(
        ([key, value]) =>
          Object.prototype.hasOwnProperty.call(rightRecord, key) &&
          jsonEqual(value, rightRecord[key]),
      )
    )
  }
  return false
}

function comparableType(left: unknown, right: unknown): boolean {
  if (left === null || right === null) return left === null && right === null
  if (Array.isArray(left) || Array.isArray(right))
    return Array.isArray(left) && Array.isArray(right)
  return typeof left === typeof right
}

function evaluateFact(
  condition: FactCondition,
  facts: ConditionFacts,
): ConditionEvaluation {
  const { path, operator, value: expected } = condition.fact
  const actual = lookup(facts, path)
  let result: TriState = 'unknown'

  if (operator === 'exists') {
    result = actual.found ? 'true' : 'false'
  } else if (actual.found) {
    const value = actual.value
    if (operator === 'truthy' || operator === 'falsy') {
      if (typeof value === 'boolean') {
        const matches = operator === 'truthy' ? value : !value
        result = matches ? 'true' : 'false'
      }
    } else if (operator === 'eq' || operator === 'neq') {
      if (comparableType(value, expected)) {
        const matches = jsonEqual(value, expected)
        result = (operator === 'eq' ? matches : !matches) ? 'true' : 'false'
      }
    } else if (operator === 'in' || operator === 'not-in') {
      if (
        Array.isArray(expected) &&
        (expected.length === 0 ||
          expected.some((item) => comparableType(item, value)))
      ) {
        const matches = expected.some((item) => jsonEqual(item, value))
        result = (operator === 'in' ? matches : !matches) ? 'true' : 'false'
      }
    } else if (operator === 'contains') {
      if (Array.isArray(value)) {
        result = value.some((item) => jsonEqual(item, expected))
          ? 'true'
          : 'false'
      } else if (typeof value === 'string' && typeof expected === 'string') {
        result = value.includes(expected) ? 'true' : 'false'
      }
    } else if (typeof value === 'number' && typeof expected === 'number') {
      const matches =
        operator === 'gt'
          ? value > expected
          : operator === 'gte'
            ? value >= expected
            : operator === 'lt'
              ? value < expected
              : value <= expected
      result = matches ? 'true' : 'false'
    }
  }

  return {
    value: result,
    accesses: [
      {
        path,
        found: actual.found,
        valueType: actual.found ? valueType(actual.value) : 'missing',
        result,
      },
    ],
  }
}

export function evaluateCondition(
  condition: Condition,
  facts: ConditionFacts,
): ConditionEvaluation {
  if ('fact' in condition) return evaluateFact(condition, facts)
  if ('not' in condition) {
    const child = evaluateCondition(condition.not, facts)
    return {
      value:
        child.value === 'unknown'
          ? 'unknown'
          : child.value === 'true'
            ? 'false'
            : 'true',
      accesses: child.accesses,
    }
  }

  const children = 'all' in condition ? condition.all : condition.any
  if (children.length === 0) {
    throw new Error('Condition groups must contain at least one child')
  }
  const evaluations = children.map((child) => evaluateCondition(child, facts))
  const values = evaluations.map((item) => item.value)
  const value: TriState =
    'all' in condition
      ? values.includes('false')
        ? 'false'
        : values.includes('unknown')
          ? 'unknown'
          : 'true'
      : values.includes('true')
        ? 'true'
        : values.includes('unknown')
          ? 'unknown'
          : 'false'
  return { value, accesses: evaluations.flatMap((item) => item.accesses) }
}

export function resolveConditionOutcome(
  condition: Condition,
  facts: ConditionFacts,
  purpose: ConditionPurpose,
): ConditionOutcome {
  const evaluation = evaluateCondition(condition, facts)
  if (evaluation.value !== 'unknown') {
    return {
      ...evaluation,
      applies: evaluation.value === 'true',
      blocksExport: false,
      warning: null,
    }
  }

  const applies = [
    'blocking-guardrail',
    'required-workflow',
    'input-visibility',
  ].includes(purpose)
  return {
    ...evaluation,
    applies,
    blocksExport: purpose === 'export-critical',
    warning: `Condition could not be resolved safely for ${purpose}`,
  }
}
