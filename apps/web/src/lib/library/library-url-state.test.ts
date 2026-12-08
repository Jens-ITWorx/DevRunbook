import { describe, expect, it } from 'vitest'

import {
  activeLibraryFilterCount,
  clearAllLibraryCriteria,
  clearLibraryCriterion,
  defaultLibraryUrlState,
  parseLibraryUrlState,
  serializeLibraryUrlState,
} from './library-url-state'

describe('Library URL state', () => {
  it('parses repeated and comma-separated filters without failing on unknown parameters', () => {
    const result = parseLibraryUrlState(
      '?q=%20root+cause%20&category=bugfixing,audit&category=bugfixing&type=guided&mode=execute&autonomy=verify&riskTier=moderate&stack=typescript&lifecycle=reviewed&quality=technical-reviewed&source=built_in&sort=title&view=dense&favorites=1&cursor=next-28&future=value',
    )

    expect(result).toEqual({
      state: {
        q: 'root cause',
        filters: {
          category: ['audit', 'bugfixing'],
          type: ['guided'],
          mode: ['execute'],
          autonomy: ['verify'],
          riskTier: ['moderate'],
          stack: ['typescript'],
          lifecycle: ['reviewed'],
          quality: ['technical-reviewed'],
          source: ['built_in'],
        },
        sort: 'title',
        view: 'dense',
        favorites: true,
        cursor: 'next-28',
      },
      warnings: [],
    })
  })

  it('drops invalid known values, retains valid siblings, and returns warnings', () => {
    const result = parseLibraryUrlState(
      `?q=${'x'.repeat(201)}&category=${'c'.repeat(81)}&type=guided,unknown&mode=magic&autonomy=verify,unbounded&riskTier=moderate,unknown&stack=${'s'.repeat(81)}&lifecycle=reviewed,published&quality=technical-reviewed,perfect&source=built_in,registry&sort=newest&view=table&favorites=sometimes&cursor=${'z'.repeat(501)}`,
    )

    expect(result.state).toEqual({
      ...defaultLibraryUrlState(),
      filters: {
        ...defaultLibraryUrlState().filters,
        type: ['guided'],
        autonomy: ['verify'],
        riskTier: ['moderate'],
        lifecycle: ['reviewed'],
        quality: ['technical-reviewed'],
        source: ['built_in'],
      },
    })
    expect(result.warnings.map(({ parameter }) => parameter)).toEqual([
      'q',
      'favorites',
      'cursor',
      'category',
      'type',
      'mode',
      'autonomy',
      'riskTier',
      'stack',
      'lifecycle',
      'quality',
      'source',
      'sort',
      'view',
    ])
  })

  it('serializes canonical state with stable parameter and value ordering', () => {
    const parsed = parseLibraryUrlState(
      '?source=private,built_in&category=zeta&category=alpha&q=%20audit%20&view=dense&sort=updated&favorites=true&cursor=page-2',
    ).state

    expect(serializeLibraryUrlState(parsed)).toBe(
      '?q=audit&category=alpha&category=zeta&source=built_in&source=private&sort=updated&view=dense&favorites=true&cursor=page-2',
    )
    expect(
      parseLibraryUrlState(serializeLibraryUrlState(parsed)).state,
    ).toEqual(parsed)
  })

  it('omits defaults and accepts a complete URL', () => {
    expect(serializeLibraryUrlState(defaultLibraryUrlState())).toBe('')
    expect(
      parseLibraryUrlState(
        new URL('https://devrunbook.example/library?q=accessibility'),
      ).state.q,
    ).toBe('accessibility')
  })

  it('counts selected facet values and favorites but not query, sort, view, or cursor', () => {
    const state = parseLibraryUrlState(
      '?q=bug&type=guided,run-pack&riskTier=moderate&favorites=true&sort=title&view=dense&cursor=next',
    ).state

    expect(activeLibraryFilterCount(state)).toBe(4)
  })

  it('clears one criterion and resets pagination without mutating other state', () => {
    const state = parseLibraryUrlState(
      '?q=bug&type=guided&riskTier=moderate&favorites=true&sort=title&view=dense&cursor=next',
    ).state

    const withoutRisk = clearLibraryCriterion(state, 'riskTier')
    expect(withoutRisk.filters.riskTier).toEqual([])
    expect(withoutRisk.filters.type).toEqual(['guided'])
    expect(withoutRisk.cursor).toBeNull()
    expect(withoutRisk.sort).toBe('title')
    expect(withoutRisk.view).toBe('dense')

    expect(clearLibraryCriterion(state, 'q').q).toBe('')
    expect(clearLibraryCriterion(state, 'favorites').favorites).toBe(false)
  })

  it('clears all discovery criteria while retaining presentation preferences', () => {
    const state = parseLibraryUrlState(
      '?q=bug&type=guided&riskTier=moderate&favorites=true&sort=quality&view=dense&cursor=next',
    ).state
    const cleared = clearAllLibraryCriteria(state)

    expect(cleared).toEqual({
      ...defaultLibraryUrlState(),
      sort: 'quality',
      view: 'dense',
    })
  })
})
