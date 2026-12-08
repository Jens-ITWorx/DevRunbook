export const libraryFilterNames = [
  'category',
  'type',
  'mode',
  'autonomy',
  'riskTier',
  'stack',
  'lifecycle',
  'quality',
  'source',
] as const

export type LibraryFilterName = (typeof libraryFilterNames)[number]

export type LibraryPlaybookType = 'quick' | 'guided' | 'run-pack'
export type LibraryWorkMode =
  'inspect' | 'plan' | 'guided' | 'execute' | 'recovery'
export type LibraryAutonomy =
  'observe' | 'diagnose' | 'plan' | 'implement' | 'verify' | 'repair'
export type LibraryRiskTier = 'low' | 'moderate' | 'high' | 'critical'
export type LibraryLifecycle =
  'draft' | 'reviewed' | 'validated' | 'battle-tested' | 'deprecated'
export type LibraryQuality =
  | 'unreviewed'
  | 'editorial-reviewed'
  | 'technical-reviewed'
  | 'evaluation-backed'
export type LibrarySource = 'built_in' | 'private' | 'imported'
export type LibrarySort = 'relevance' | 'updated' | 'title' | 'quality'
export type LibraryView = 'card' | 'dense'

export interface LibraryFilters {
  readonly category: readonly string[]
  readonly type: readonly LibraryPlaybookType[]
  readonly mode: readonly LibraryWorkMode[]
  readonly autonomy: readonly LibraryAutonomy[]
  readonly riskTier: readonly LibraryRiskTier[]
  readonly stack: readonly string[]
  readonly lifecycle: readonly LibraryLifecycle[]
  readonly quality: readonly LibraryQuality[]
  readonly source: readonly LibrarySource[]
}

export interface LibraryUrlState {
  readonly q: string
  readonly filters: LibraryFilters
  readonly sort: LibrarySort
  readonly view: LibraryView
  readonly favorites: boolean
  readonly cursor: string | null
}

export interface LibraryUrlWarning {
  readonly parameter: string
  readonly value: string
  readonly message: string
}

export interface ParsedLibraryUrlState {
  readonly state: LibraryUrlState
  readonly warnings: readonly LibraryUrlWarning[]
}

const playbookTypes = new Set<LibraryPlaybookType>([
  'quick',
  'guided',
  'run-pack',
])
const workModes = new Set<LibraryWorkMode>([
  'inspect',
  'plan',
  'guided',
  'execute',
  'recovery',
])
const autonomies = new Set<LibraryAutonomy>([
  'observe',
  'diagnose',
  'plan',
  'implement',
  'verify',
  'repair',
])
const riskTiers = new Set<LibraryRiskTier>([
  'low',
  'moderate',
  'high',
  'critical',
])
const lifecycles = new Set<LibraryLifecycle>([
  'draft',
  'reviewed',
  'validated',
  'battle-tested',
  'deprecated',
])
const qualities = new Set<LibraryQuality>([
  'unreviewed',
  'editorial-reviewed',
  'technical-reviewed',
  'evaluation-backed',
])
const sources = new Set<LibrarySource>(['built_in', 'private', 'imported'])
const sorts = new Set<LibrarySort>(['relevance', 'updated', 'title', 'quality'])
const views = new Set<LibraryView>(['card', 'dense'])

const emptyFilters = (): LibraryFilters => ({
  category: [],
  type: [],
  mode: [],
  autonomy: [],
  riskTier: [],
  stack: [],
  lifecycle: [],
  quality: [],
  source: [],
})

export function defaultLibraryUrlState(): LibraryUrlState {
  return {
    q: '',
    filters: emptyFilters(),
    sort: 'relevance',
    view: 'card',
    favorites: false,
    cursor: null,
  }
}

function parametersFrom(
  input: string | URL | URLSearchParams,
): URLSearchParams {
  if (input instanceof URLSearchParams) return new URLSearchParams(input)
  if (input instanceof URL) return new URLSearchParams(input.searchParams)
  if (/^[A-Za-z][A-Za-z\d+.-]*:\/\//u.test(input)) {
    return new URL(input).searchParams
  }
  return new URLSearchParams(input.startsWith('?') ? input.slice(1) : input)
}

function splitValues(parameters: URLSearchParams, name: string): string[] {
  return parameters
    .getAll(name)
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean)
}

function uniqueSorted<T extends string>(values: readonly T[]): T[] {
  return [...new Set(values)].sort((left, right) =>
    left.localeCompare(right, 'en'),
  )
}

function arbitraryValues(
  parameters: URLSearchParams,
  name: 'category' | 'stack',
  warnings: LibraryUrlWarning[],
): string[] {
  return uniqueSorted(
    splitValues(parameters, name).filter((value) => {
      if (value.length <= 80) return true
      warnings.push({
        parameter: name,
        value,
        message: `${name} values must be at most 80 characters`,
      })
      return false
    }),
  )
}

function enumValues<T extends string>(
  parameters: URLSearchParams,
  name: LibraryFilterName,
  allowed: ReadonlySet<T>,
  warnings: LibraryUrlWarning[],
): T[] {
  const accepted: T[] = []
  for (const value of splitValues(parameters, name)) {
    if (allowed.has(value as T)) {
      accepted.push(value as T)
    } else {
      warnings.push({
        parameter: name,
        value,
        message: `${name} contains an unsupported value`,
      })
    }
  }
  return uniqueSorted(accepted)
}

function lastValue(parameters: URLSearchParams, name: string): string | null {
  const values = parameters.getAll(name)
  return values.length > 0 ? (values.at(-1)?.trim() ?? null) : null
}

function scalarEnum<T extends string>(
  parameters: URLSearchParams,
  name: string,
  allowed: ReadonlySet<T>,
  fallback: T,
  warnings: LibraryUrlWarning[],
): T {
  const value = lastValue(parameters, name)
  if (!value) return fallback
  if (allowed.has(value as T)) return value as T
  warnings.push({
    parameter: name,
    value,
    message: `${name} contains an unsupported value`,
  })
  return fallback
}

export function parseLibraryUrlState(
  input: string | URL | URLSearchParams,
): ParsedLibraryUrlState {
  const parameters = parametersFrom(input)
  const warnings: LibraryUrlWarning[] = []
  const rawQuery = lastValue(parameters, 'q') ?? ''
  const q = rawQuery.length <= 200 ? rawQuery : ''
  if (rawQuery.length > 200) {
    warnings.push({
      parameter: 'q',
      value: rawQuery,
      message: 'q must be at most 200 characters',
    })
  }

  const rawFavorites = lastValue(parameters, 'favorites')
  let favorites = false
  if (rawFavorites === 'true' || rawFavorites === '1') favorites = true
  else if (rawFavorites && rawFavorites !== 'false' && rawFavorites !== '0') {
    warnings.push({
      parameter: 'favorites',
      value: rawFavorites,
      message: 'favorites must be true or false',
    })
  }

  const rawCursor = lastValue(parameters, 'cursor')
  const cursor = rawCursor && rawCursor.length <= 500 ? rawCursor : null
  if (rawCursor && rawCursor.length > 500) {
    warnings.push({
      parameter: 'cursor',
      value: rawCursor,
      message: 'cursor must be at most 500 characters',
    })
  }

  return {
    state: {
      q,
      filters: {
        category: arbitraryValues(parameters, 'category', warnings),
        type: enumValues(parameters, 'type', playbookTypes, warnings),
        mode: enumValues(parameters, 'mode', workModes, warnings),
        autonomy: enumValues(parameters, 'autonomy', autonomies, warnings),
        riskTier: enumValues(parameters, 'riskTier', riskTiers, warnings),
        stack: arbitraryValues(parameters, 'stack', warnings),
        lifecycle: enumValues(parameters, 'lifecycle', lifecycles, warnings),
        quality: enumValues(parameters, 'quality', qualities, warnings),
        source: enumValues(parameters, 'source', sources, warnings),
      },
      sort: scalarEnum(parameters, 'sort', sorts, 'relevance', warnings),
      view: scalarEnum(parameters, 'view', views, 'card', warnings),
      favorites,
      cursor,
    },
    warnings,
  }
}

export function serializeLibraryUrlState(state: LibraryUrlState): string {
  const parameters = new URLSearchParams()
  if (state.q.trim()) parameters.set('q', state.q.trim())
  for (const name of libraryFilterNames) {
    for (const value of uniqueSorted(state.filters[name])) {
      parameters.append(name, value)
    }
  }
  if (state.sort !== 'relevance') parameters.set('sort', state.sort)
  if (state.view !== 'card') parameters.set('view', state.view)
  if (state.favorites) parameters.set('favorites', 'true')
  if (state.cursor) parameters.set('cursor', state.cursor)
  const query = parameters.toString()
  return query ? `?${query}` : ''
}

export function activeLibraryFilterCount(state: LibraryUrlState): number {
  return (
    libraryFilterNames.reduce(
      (total, name) => total + state.filters[name].length,
      0,
    ) + (state.favorites ? 1 : 0)
  )
}

export type ClearableLibraryCriterion = LibraryFilterName | 'q' | 'favorites'

export function clearLibraryCriterion(
  state: LibraryUrlState,
  criterion: ClearableLibraryCriterion,
): LibraryUrlState {
  if (criterion === 'q') return { ...state, q: '', cursor: null }
  if (criterion === 'favorites') {
    return { ...state, favorites: false, cursor: null }
  }
  return {
    ...state,
    filters: { ...state.filters, [criterion]: [] },
    cursor: null,
  }
}

export function clearAllLibraryCriteria(
  state: LibraryUrlState,
): LibraryUrlState {
  return {
    ...state,
    q: '',
    filters: emptyFilters(),
    favorites: false,
    cursor: null,
  }
}
