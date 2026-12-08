import { describe, expect, it, vi } from 'vitest'

import {
  compareSemanticVersions,
  DrizzlePlaybookCatalog,
  effectiveCatalogSources,
  type PersistedPlaybookVersionRow,
  type PlaybookCatalogQuery,
  type PlaybookCatalogRowSource,
  type PlaybookSource,
} from './playbook-catalog'

function row(
  version: string,
  lifecycle = 'reviewed',
  overrides: Partial<PersistedPlaybookVersionRow> = {},
): PersistedPlaybookVersionRow {
  return {
    playbookId: 'playbook-1',
    slug: 'root-cause-bugfix',
    source: 'built_in',
    versionId: `version-${version}`,
    version,
    lifecycle,
    title: 'Root-Cause Bug Fix',
    summary: 'Find the defect and prove the repair.',
    category: 'implementation',
    riskTier: 'moderate',
    digest: version.padEnd(64, '0').slice(0, 64),
    manifest: {
      metadata: { tags: ['bugfix', 'testing'] },
      spec: {
        type: 'guided',
        modes: ['execute'],
        defaultMode: 'execute',
        autonomy: { min: 'diagnose', default: 'verify', max: 'repair' },
        compatibility: { languages: ['typescript'] },
      },
      quality: { reviewStatus: 'technical-reviewed' },
    },
    template: '# Mission\n',
    publishedAt: new Date('2026-01-01T00:00:00.000Z'),
    searchMatches: true,
    ...overrides,
  }
}

class FakeRows implements PlaybookCatalogRowSource {
  readonly listPublished = vi.fn(async (_query: PlaybookCatalogQuery) => {
    void _query
    return this.values
  })
  readonly listPublishedBySlug = vi.fn(
    async (slug: string, source?: PlaybookSource) =>
      this.values.filter(
        (value) => value.slug === slug && (!source || value.source === source),
      ),
  )
  readonly findPublishedVersion = vi.fn(
    async (slug: string, version: string, source?: PlaybookSource) =>
      this.values.find(
        (value) =>
          value.slug === slug &&
          value.version === version &&
          (!source || value.source === source),
      ) ?? null,
  )

  constructor(readonly values: readonly PersistedPlaybookVersionRow[]) {}
}

describe('Semantic Version precedence', () => {
  it('handles numeric components, prereleases, and build metadata', () => {
    expect(compareSemanticVersions('1.10.0', '1.9.0')).toBeGreaterThan(0)
    expect(compareSemanticVersions('2.0.0', '2.0.0-rc.1')).toBeGreaterThan(0)
    expect(
      compareSemanticVersions('2.0.0-rc.10', '2.0.0-rc.2'),
    ).toBeGreaterThan(0)
    expect(compareSemanticVersions('1.0.0+two', '1.0.0+one')).toBe(0)
  })
})

describe('catalog source normalization', () => {
  it('uses the catalog defaults for omitted and empty source filters', () => {
    expect(effectiveCatalogSources(undefined)).toEqual([
      'built_in',
      'private',
      'imported',
    ])
    expect(effectiveCatalogSources([])).toEqual([
      'built_in',
      'private',
      'imported',
    ])
    expect(effectiveCatalogSources(['private'])).toEqual(['private'])
  })
})

describe('DrizzlePlaybookCatalog', () => {
  it('returns one deterministic recommended version per playbook', async () => {
    const rows = new FakeRows([
      row('3.0.0', 'deprecated'),
      row('2.0.0-rc.1', 'validated'),
      row('1.10.0', 'battle-tested'),
      row('2.0.0', 'draft'),
      row('1.9.0'),
      row('1.0.0', 'reviewed', {
        playbookId: 'playbook-2',
        slug: 'accessibility-audit',
        versionId: 'accessibility-1',
        title: 'Accessibility Audit',
      }),
    ])
    const catalog = new DrizzlePlaybookCatalog(rows)

    await expect(catalog.list()).resolves.toMatchObject([
      { slug: 'accessibility-audit', currentVersion: '1.0.0' },
      {
        slug: 'root-cause-bugfix',
        currentVersion: '2.0.0-rc.1',
        lifecycle: 'validated',
        source: 'built_in',
        type: 'guided',
        defaultMode: 'execute',
        defaultAutonomy: 'verify',
        tags: ['bugfix', 'testing'],
      },
    ])
  })

  it('forwards typed filters to the searchable row source', async () => {
    const rows = new FakeRows([row('1.0.0')])
    const catalog = new DrizzlePlaybookCatalog(rows)
    const query: PlaybookCatalogQuery = {
      q: 'root cause',
      category: ['implementation'],
      riskTier: ['moderate'],
      lifecycle: ['reviewed'],
      source: ['built_in'],
    }

    await catalog.list(query)

    expect(rows.listPublished).toHaveBeenCalledWith(query, undefined)
  })

  it('treats an empty source selection as the default catalog scope', async () => {
    const rows = new FakeRows([row('1.0.0')])
    const catalog = new DrizzlePlaybookCatalog(rows)

    await expect(catalog.list({ source: [] })).resolves.toMatchObject([
      { slug: 'root-cause-bugfix', source: 'built_in' },
    ])
  })

  it('filters type, mode, autonomy range, stack, quality and favorites', async () => {
    const rows = new FakeRows([
      row('1.0.0', 'reviewed', { favorite: true }),
      row('1.0.0', 'reviewed', {
        playbookId: 'playbook-2',
        slug: 'other-playbook',
        versionId: 'other-version',
        manifest: {
          metadata: { tags: ['other'] },
          spec: {
            type: 'quick',
            modes: ['inspect'],
            defaultMode: 'inspect',
            autonomy: {
              min: 'observe',
              default: 'diagnose',
              max: 'plan',
            },
            compatibility: { languages: ['go'] },
          },
          quality: { reviewStatus: 'editorial-reviewed' },
        },
      }),
    ])
    const catalog = new DrizzlePlaybookCatalog(rows)

    await expect(
      catalog.list({
        type: ['guided'],
        mode: ['execute'],
        autonomy: ['repair'],
        stack: ['TypeScript'],
        quality: ['technical-reviewed'],
        favorite: true,
      }),
    ).resolves.toMatchObject([
      {
        slug: 'root-cause-bugfix',
        supportedModes: ['execute'],
        autonomyMin: 'diagnose',
        autonomyMax: 'repair',
        stacks: ['typescript'],
        qualityStatus: 'technical-reviewed',
        favorite: true,
      },
    ])
  })

  it('sorts deterministically by update, title, quality and relevance', async () => {
    const rows = new FakeRows([
      row('1.0.0', 'reviewed', {
        publishedAt: new Date('2026-01-01T00:00:00Z'),
      }),
      row('1.0.0', 'reviewed', {
        playbookId: 'playbook-2',
        slug: 'accessibility-audit',
        versionId: 'accessibility-version',
        title: 'Accessibility Audit',
        publishedAt: new Date('2026-02-01T00:00:00Z'),
        manifest: {
          metadata: { tags: ['accessibility'] },
          spec: {
            type: 'guided',
            modes: ['inspect'],
            defaultMode: 'inspect',
            autonomy: {
              min: 'observe',
              default: 'diagnose',
              max: 'plan',
            },
            compatibility: {},
          },
          quality: { reviewStatus: 'editorial-reviewed' },
        },
      }),
    ])
    const catalog = new DrizzlePlaybookCatalog(rows)

    await expect(catalog.list({ sort: 'updated' })).resolves.toMatchObject([
      { slug: 'accessibility-audit' },
      { slug: 'root-cause-bugfix' },
    ])
    await expect(catalog.list({ sort: 'title' })).resolves.toMatchObject([
      { title: 'Accessibility Audit' },
      { title: 'Root-Cause Bug Fix' },
    ])
    await expect(catalog.list({ sort: 'quality' })).resolves.toMatchObject([
      { slug: 'root-cause-bugfix' },
      { slug: 'accessibility-audit' },
    ])
    await expect(
      catalog.list({ q: 'bugfix', sort: 'relevance' }),
    ).resolves.toMatchObject([
      { slug: 'root-cause-bugfix', matchReasons: ['tag'] },
      { slug: 'accessibility-audit' },
    ])
  })

  it('applies filters to the recommended projection rather than an older version', async () => {
    const rows = new FakeRows([
      row('2.0.0', 'validated', { category: 'implementation' }),
      row('1.0.0', 'reviewed', { category: 'audit' }),
    ])
    const catalog = new DrizzlePlaybookCatalog(rows)

    await expect(catalog.list({ category: ['audit'] })).resolves.toHaveLength(0)
    await expect(
      catalog.list({
        q: 'root cause',
        category: ['implementation'],
        riskTier: ['moderate'],
        lifecycle: ['validated'],
        source: ['built_in'],
      }),
    ).resolves.toMatchObject([
      { slug: 'root-cause-bugfix', currentVersion: '2.0.0' },
    ])
  })

  it('allows explicit draft and deprecated lifecycle browsing without changing the default', async () => {
    const rows = new FakeRows([
      row('3.0.0', 'deprecated'),
      row('2.0.0', 'draft'),
      row('1.0.0', 'validated'),
    ])
    const catalog = new DrizzlePlaybookCatalog(rows)

    await expect(catalog.list()).resolves.toMatchObject([
      { currentVersion: '1.0.0', lifecycle: 'validated' },
    ])
    await expect(
      catalog.list({ lifecycle: ['deprecated'] }),
    ).resolves.toMatchObject([
      { currentVersion: '3.0.0', lifecycle: 'deprecated' },
    ])
    await expect(catalog.list({ lifecycle: ['draft'] })).resolves.toMatchObject(
      [{ currentVersion: '2.0.0', lifecycle: 'draft' }],
    )
  })

  it('returns current safe content and complete published version history', async () => {
    const rows = new FakeRows([
      row('2.0.0', 'deprecated'),
      row('1.10.0', 'validated'),
      row('1.9.0', 'reviewed'),
    ])
    const catalog = new DrizzlePlaybookCatalog(rows)

    const detail = await catalog.findBySlug('root-cause-bugfix', 'built_in')
    expect(detail?.current).toMatchObject({
      version: '1.10.0',
      lifecycle: 'validated',
      template: '# Mission\n',
      quality: { reviewStatus: 'technical-reviewed' },
    })
    expect(detail?.versions.map(({ version }) => version)).toEqual([
      '2.0.0',
      '1.10.0',
      '1.9.0',
    ])

    await expect(
      catalog.findVersionBySlug('root-cause-bugfix', '2.0.0', 'built_in'),
    ).resolves.toMatchObject({
      version: '2.0.0',
      lifecycle: 'deprecated',
      manifest: { metadata: { tags: ['bugfix', 'testing'] } },
    })
  })

  it('keeps deprecated-only identities readable without recommending them in the default list', async () => {
    const rows = new FakeRows([row('2.0.0', 'deprecated')])
    const catalog = new DrizzlePlaybookCatalog(rows)

    await expect(catalog.list()).resolves.toEqual([])
    await expect(
      catalog.findBySlug('root-cause-bugfix', 'built_in'),
    ).resolves.toMatchObject({
      current: { version: '2.0.0', lifecycle: 'deprecated' },
    })
  })

  it('keeps Milestone 0 built-in summary callers compatible', async () => {
    const rows = new FakeRows([
      row('2.0.0', 'deprecated'),
      row('1.10.0', 'validated'),
    ])
    const catalog = new DrizzlePlaybookCatalog(rows)

    await expect(catalog.listBuiltIns()).resolves.toEqual([
      expect.objectContaining({
        slug: 'root-cause-bugfix',
        version: '1.10.0',
        lifecycle: 'validated',
      }),
    ])
    await expect(
      catalog.findBuiltInBySlug('root-cause-bugfix'),
    ).resolves.toMatchObject({ version: '1.10.0' })
  })
})
