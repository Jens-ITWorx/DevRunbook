import { and, asc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm'

import { getDatabase } from '../index'
import { playbooks, playbookVersions } from '../schema'

export type PlaybookLifecycle =
  'draft' | 'reviewed' | 'validated' | 'battle-tested' | 'deprecated'

export type PlaybookRiskTier = 'low' | 'moderate' | 'high' | 'critical'
export type PlaybookSource = 'built_in' | 'private' | 'imported'
export type PlaybookType = 'quick' | 'guided' | 'run-pack'
export type PlaybookMode =
  'inspect' | 'plan' | 'guided' | 'execute' | 'recovery'
export type PlaybookAutonomy =
  'observe' | 'diagnose' | 'plan' | 'implement' | 'verify' | 'repair'
export type PlaybookQualityStatus =
  | 'unreviewed'
  | 'editorial-reviewed'
  | 'technical-reviewed'
  | 'evaluation-backed'
export type PlaybookSort = 'relevance' | 'updated' | 'title' | 'quality'

export interface PlaybookCatalogScope {
  readonly workspaceId: string
  readonly userId?: string
}

export interface PlaybookCatalogQuery {
  readonly q?: string
  readonly category?: readonly string[]
  readonly type?: readonly PlaybookType[]
  readonly mode?: readonly PlaybookMode[]
  readonly autonomy?: readonly PlaybookAutonomy[]
  readonly riskTier?: readonly PlaybookRiskTier[]
  readonly stack?: readonly string[]
  readonly lifecycle?: readonly PlaybookLifecycle[]
  readonly quality?: readonly PlaybookQualityStatus[]
  readonly source?: readonly PlaybookSource[]
  readonly favorite?: boolean
  readonly sort?: PlaybookSort
}

export interface PlaybookCatalogSummary {
  readonly id: string
  readonly slug: string
  readonly title: string
  readonly summary: string
  readonly category: string
  readonly source: PlaybookSource
  readonly currentVersion: string
  readonly lifecycle: PlaybookLifecycle
  readonly riskTier: PlaybookRiskTier
  readonly type: string
  readonly defaultMode: string
  readonly defaultAutonomy: string
  readonly supportedModes: readonly string[]
  readonly autonomyMin: string
  readonly autonomyMax: string
  readonly stacks: readonly string[]
  readonly qualityStatus: string
  readonly publishedAt: Date
  readonly favorite: boolean
  readonly tags: readonly string[]
  readonly matchReasons: readonly string[]
  readonly digest: string
}

export interface PlaybookVersionSummary {
  readonly version: string
  readonly lifecycle: PlaybookLifecycle
  readonly publishedAt: Date
  readonly digest: string
}

export interface SafePlaybookVersionProjection {
  readonly id: string
  readonly playbookId: string
  readonly version: string
  readonly digest: string
  readonly lifecycle: PlaybookLifecycle
  readonly manifest: Readonly<Record<string, unknown>>
  readonly template: string
  readonly quality: Readonly<Record<string, unknown>>
  readonly publishedAt: Date
}

export interface PlaybookCatalogDetail {
  readonly id: string
  readonly slug: string
  readonly source: PlaybookSource
  readonly favorite: boolean
  readonly current: SafePlaybookVersionProjection | null
  readonly versions: readonly PlaybookVersionSummary[]
}

/** Compatibility shape used by the Milestone 0 web slice. */
export interface PersistedPlaybookSummary {
  readonly slug: string
  readonly title: string
  readonly version: string
  readonly lifecycle: string
  readonly category: string
  readonly riskTier: string
  readonly summary: string
  readonly digest: string
}

export interface PersistedPlaybookVersionRow {
  readonly playbookId: string
  readonly slug: string
  readonly source: string
  readonly versionId: string
  readonly version: string
  readonly lifecycle: string
  readonly title: string
  readonly summary: string
  readonly category: string
  readonly riskTier: string
  readonly digest: string
  readonly manifest: unknown
  readonly template: string
  readonly publishedAt: Date
  readonly searchMatches?: boolean
  readonly favorite?: boolean
}

export interface PlaybookCatalogRowSource {
  listPublished(
    query: PlaybookCatalogQuery,
    scope?: PlaybookCatalogScope,
  ): Promise<readonly PersistedPlaybookVersionRow[]>
  listPublishedBySlug(
    slug: string,
    source?: PlaybookSource,
    scope?: PlaybookCatalogScope,
  ): Promise<readonly PersistedPlaybookVersionRow[]>
  findPublishedVersion(
    slug: string,
    version: string,
    source?: PlaybookSource,
    scope?: PlaybookCatalogScope,
  ): Promise<PersistedPlaybookVersionRow | null>
}

const catalogSources: readonly PlaybookSource[] = [
  'built_in',
  'private',
  'imported',
]

export function effectiveCatalogSources(
  source: readonly PlaybookSource[] | undefined,
): readonly PlaybookSource[] {
  return source?.length ? source : catalogSources
}
const recommendedLifecycles: readonly PlaybookLifecycle[] = [
  'reviewed',
  'validated',
  'battle-tested',
]
const autonomyLevels: readonly PlaybookAutonomy[] = [
  'observe',
  'diagnose',
  'plan',
  'implement',
  'verify',
  'repair',
]

function isSource(value: string): value is PlaybookSource {
  return catalogSources.includes(value as PlaybookSource)
}

function isLifecycle(value: string): value is PlaybookLifecycle {
  return [
    'draft',
    'reviewed',
    'validated',
    'battle-tested',
    'deprecated',
  ].includes(value)
}

function isRiskTier(value: string): value is PlaybookRiskTier {
  return ['low', 'moderate', 'high', 'critical'].includes(value)
}

function object(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {}
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function strings(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function stackValues(spec: Readonly<Record<string, unknown>>): string[] {
  const compatibility = object(spec.compatibility)
  return [
    'languages',
    'frameworks',
    'packageManagers',
    'databases',
    'deploymentTypes',
  ].flatMap((field) => [...strings(compatibility[field])])
}

function matchReasons(
  row: PersistedPlaybookVersionRow,
  queryText: string | undefined,
): string[] {
  const q = queryText?.trim().toLocaleLowerCase('en')
  if (!q) return []
  const manifest = object(row.manifest)
  const metadata = object(manifest.metadata)
  const spec = object(manifest.spec)
  const intent = object(spec.intent)
  const fields: Array<[string, readonly string[]]> = [
    ['title', [row.title]],
    ['summary', [row.summary]],
    ['category', [row.category]],
    ['tag', strings(metadata.tags)],
    ['problem', [string(intent.problem)]],
    ['outcome', [string(intent.outcome)]],
    ['stack', stackValues(spec)],
  ]
  const tokens = q.split(/\s+/u).filter(Boolean)
  const reasons = fields
    .filter(([, values]) =>
      values.some((value) =>
        tokens.some((token) => value.toLocaleLowerCase('en').includes(token)),
      ),
    )
    .map(([field]) => field)
  return reasons.length > 0 ? reasons : ['indexed-content']
}

function supportsAutonomy(
  spec: Readonly<Record<string, unknown>>,
  requested: readonly PlaybookAutonomy[],
): boolean {
  if (requested.length === 0) return true
  const autonomy = object(spec.autonomy)
  const minimum = autonomyLevels.indexOf(
    string(autonomy.min) as PlaybookAutonomy,
  )
  const maximum = autonomyLevels.indexOf(
    string(autonomy.max) as PlaybookAutonomy,
  )
  return requested.some((level) => {
    const index = autonomyLevels.indexOf(level)
    return (
      minimum >= 0 && maximum >= minimum && index >= minimum && index <= maximum
    )
  })
}

interface ParsedSemver {
  readonly core: readonly [number, number, number]
  readonly prerelease: readonly string[]
}

function parseSemver(value: string): ParsedSemver | null {
  const match =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(
      value,
    )
  if (!match) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4]?.split('.') ?? [],
  }
}

function compareIdentifiers(left: string, right: string): number {
  const leftNumeric = /^\d+$/u.test(left)
  const rightNumeric = /^\d+$/u.test(right)
  if (leftNumeric && rightNumeric) return Number(left) - Number(right)
  if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1
  return left < right ? -1 : left > right ? 1 : 0
}

/** Returns a positive number when left has higher Semantic Version precedence. */
export function compareSemanticVersions(left: string, right: string): number {
  const parsedLeft = parseSemver(left)
  const parsedRight = parseSemver(right)
  if (!parsedLeft || !parsedRight) {
    throw new Error(`Invalid persisted Semantic Version: ${left}, ${right}`)
  }
  for (let index = 0; index < 3; index += 1) {
    const difference = parsedLeft.core[index]! - parsedRight.core[index]!
    if (difference !== 0) return difference
  }
  if (parsedLeft.prerelease.length === 0)
    return parsedRight.prerelease.length === 0 ? 0 : 1
  if (parsedRight.prerelease.length === 0) return -1
  const length = Math.max(
    parsedLeft.prerelease.length,
    parsedRight.prerelease.length,
  )
  for (let index = 0; index < length; index += 1) {
    const leftIdentifier = parsedLeft.prerelease[index]
    const rightIdentifier = parsedRight.prerelease[index]
    if (leftIdentifier === undefined) return -1
    if (rightIdentifier === undefined) return 1
    const difference = compareIdentifiers(leftIdentifier, rightIdentifier)
    if (difference !== 0) return difference
  }
  return 0
}

function compareRowsNewestFirst(
  left: PersistedPlaybookVersionRow,
  right: PersistedPlaybookVersionRow,
): number {
  const precedence = compareSemanticVersions(left.version, right.version)
  if (precedence !== 0) return -precedence
  const versionTie = left.version.localeCompare(right.version, 'en')
  return versionTie !== 0
    ? versionTie
    : left.versionId.localeCompare(right.versionId, 'en')
}

function safeVersion(
  row: PersistedPlaybookVersionRow,
): SafePlaybookVersionProjection {
  if (!isLifecycle(row.lifecycle))
    throw new Error(`Invalid persisted lifecycle: ${row.lifecycle}`)
  const manifest = object(row.manifest)
  return {
    id: row.versionId,
    playbookId: row.playbookId,
    version: row.version,
    digest: row.digest,
    lifecycle: row.lifecycle,
    manifest,
    template: row.template,
    quality: object(manifest.quality),
    publishedAt: row.publishedAt,
  }
}

function summary(
  row: PersistedPlaybookVersionRow,
  queryText?: string,
): PlaybookCatalogSummary {
  if (!isSource(row.source))
    throw new Error(`Invalid persisted catalog source: ${row.source}`)
  if (!isLifecycle(row.lifecycle))
    throw new Error(`Invalid persisted lifecycle: ${row.lifecycle}`)
  if (!isRiskTier(row.riskTier))
    throw new Error(`Invalid persisted risk tier: ${row.riskTier}`)
  const manifest = object(row.manifest)
  const metadata = object(manifest.metadata)
  const spec = object(manifest.spec)
  const autonomy = object(spec.autonomy)
  const quality = object(manifest.quality)
  return {
    id: row.playbookId,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    category: row.category,
    source: row.source,
    currentVersion: row.version,
    lifecycle: row.lifecycle,
    riskTier: row.riskTier,
    type: string(spec.type),
    defaultMode: string(spec.defaultMode),
    defaultAutonomy: string(autonomy.default),
    supportedModes: strings(spec.modes),
    autonomyMin: string(autonomy.min),
    autonomyMax: string(autonomy.max),
    stacks: stackValues(spec),
    qualityStatus: string(quality.reviewStatus),
    publishedAt: row.publishedAt,
    favorite: row.favorite === true,
    tags: strings(metadata.tags),
    matchReasons: matchReasons(row, queryText),
    digest: row.digest,
  }
}

function selectRecommended(
  rows: readonly PersistedPlaybookVersionRow[],
): PersistedPlaybookVersionRow[] {
  const selected = new Map<string, PersistedPlaybookVersionRow>()
  for (const row of rows) {
    if (
      !isLifecycle(row.lifecycle) ||
      !recommendedLifecycles.includes(row.lifecycle)
    ) {
      continue
    }
    const current = selected.get(row.playbookId)
    if (!current || compareRowsNewestFirst(row, current) < 0) {
      selected.set(row.playbookId, row)
    }
  }
  return [...selected.values()].sort(
    (left, right) =>
      left.slug.localeCompare(right.slug, 'en') ||
      left.playbookId.localeCompare(right.playbookId, 'en'),
  )
}

function selectForCatalog(
  rows: readonly PersistedPlaybookVersionRow[],
  query: PlaybookCatalogQuery,
): PersistedPlaybookVersionRow[] {
  if (!query.lifecycle?.length) return selectRecommended(rows)
  const candidates = rows.filter(
    (row) =>
      isLifecycle(row.lifecycle) && query.lifecycle!.includes(row.lifecycle),
  )
  const selected = new Map<string, PersistedPlaybookVersionRow>()
  for (const row of candidates) {
    const current = selected.get(row.playbookId)
    const rowRecommended = recommendedLifecycles.includes(
      row.lifecycle as PlaybookLifecycle,
    )
    const currentRecommended =
      current !== undefined &&
      recommendedLifecycles.includes(current.lifecycle as PlaybookLifecycle)
    if (
      !current ||
      (rowRecommended && !currentRecommended) ||
      (rowRecommended === currentRecommended &&
        compareRowsNewestFirst(row, current) < 0)
    ) {
      selected.set(row.playbookId, row)
    }
  }
  return [...selected.values()].sort(
    (left, right) =>
      left.slug.localeCompare(right.slug, 'en') ||
      left.playbookId.localeCompare(right.playbookId, 'en'),
  )
}

function matchesQuery(
  row: PersistedPlaybookVersionRow,
  query: PlaybookCatalogQuery,
): boolean {
  const q = query.q?.trim()
  const manifest = object(row.manifest)
  const spec = object(manifest.spec)
  const quality = object(manifest.quality)
  const requestedStacks = query.stack?.map((value) =>
    value.toLocaleLowerCase('en'),
  )
  const availableStacks = stackValues(spec).map((value) =>
    value.toLocaleLowerCase('en'),
  )
  return (
    (!q || row.searchMatches === true) &&
    (!query.category?.length || query.category.includes(row.category)) &&
    (!query.type?.length ||
      query.type.includes(string(spec.type) as PlaybookType)) &&
    (!query.mode?.length ||
      strings(spec.modes).some((mode) =>
        query.mode!.includes(mode as PlaybookMode),
      )) &&
    (!query.autonomy?.length || supportsAutonomy(spec, query.autonomy)) &&
    (!query.riskTier?.length ||
      (isRiskTier(row.riskTier) && query.riskTier.includes(row.riskTier))) &&
    (!requestedStacks?.length ||
      requestedStacks.some((stack) => availableStacks.includes(stack))) &&
    (!query.lifecycle?.length ||
      (isLifecycle(row.lifecycle) &&
        query.lifecycle.includes(row.lifecycle))) &&
    (!query.quality?.length ||
      query.quality.includes(
        string(quality.reviewStatus) as PlaybookQualityStatus,
      )) &&
    (!query.source?.length ||
      (isSource(row.source) && query.source.includes(row.source))) &&
    (query.favorite !== true || row.favorite === true)
  )
}

const qualityRank: Record<string, number> = {
  unreviewed: 0,
  'editorial-reviewed': 1,
  'technical-reviewed': 2,
  'evaluation-backed': 3,
}
const matchReasonWeight: Record<string, number> = {
  title: 8,
  tag: 6,
  problem: 5,
  outcome: 5,
  summary: 4,
  stack: 3,
  category: 2,
  'indexed-content': 1,
}

function sortSummaries(
  items: PlaybookCatalogSummary[],
  sort: PlaybookSort = 'relevance',
): PlaybookCatalogSummary[] {
  const stable = (
    left: PlaybookCatalogSummary,
    right: PlaybookCatalogSummary,
  ) =>
    left.slug.localeCompare(right.slug, 'en') ||
    left.id.localeCompare(right.id, 'en')
  return items.sort((left, right) => {
    if (sort === 'updated') {
      const difference =
        right.publishedAt.getTime() - left.publishedAt.getTime()
      return difference || stable(left, right)
    }
    if (sort === 'title') {
      return left.title.localeCompare(right.title, 'en') || stable(left, right)
    }
    if (sort === 'quality') {
      const difference =
        (qualityRank[right.qualityStatus] ?? -1) -
        (qualityRank[left.qualityStatus] ?? -1)
      return difference || stable(left, right)
    }
    const score = (item: PlaybookCatalogSummary) =>
      item.matchReasons.reduce(
        (total, reason) => total + (matchReasonWeight[reason] ?? 0),
        0,
      )
    return score(right) - score(left) || stable(left, right)
  })
}

class DrizzlePlaybookCatalogRowSource implements PlaybookCatalogRowSource {
  async listPublished(
    query: PlaybookCatalogQuery,
    scope?: PlaybookCatalogScope,
  ): Promise<readonly PersistedPlaybookVersionRow[]> {
    const q = query.q?.trim()
    const predicates = [
      isNotNull(playbookVersions.publishedAt),
      inArray(playbooks.sourceType, [...effectiveCatalogSources(query.source)]),
      scope
        ? or(
            eq(playbooks.sourceType, 'built_in'),
            eq(playbooks.workspaceId, scope.workspaceId),
          )
        : eq(playbooks.sourceType, 'built_in'),
    ]
    return this.selectRows(and(...predicates), q, scope)
  }

  async listPublishedBySlug(
    slug: string,
    source?: PlaybookSource,
    scope?: PlaybookCatalogScope,
  ): Promise<readonly PersistedPlaybookVersionRow[]> {
    return this.selectRows(
      and(
        isNotNull(playbookVersions.publishedAt),
        eq(playbooks.slug, slug),
        source ? eq(playbooks.sourceType, source) : undefined,
        inArray(playbooks.sourceType, [...catalogSources]),
        scope
          ? or(
              eq(playbooks.sourceType, 'built_in'),
              eq(playbooks.workspaceId, scope.workspaceId),
            )
          : eq(playbooks.sourceType, 'built_in'),
      ),
      undefined,
      scope,
    )
  }

  async findPublishedVersion(
    slug: string,
    version: string,
    source?: PlaybookSource,
    scope?: PlaybookCatalogScope,
  ): Promise<PersistedPlaybookVersionRow | null> {
    const rows = await this.selectRows(
      and(
        isNotNull(playbookVersions.publishedAt),
        eq(playbooks.slug, slug),
        eq(playbookVersions.semanticVersion, version),
        source ? eq(playbooks.sourceType, source) : undefined,
        inArray(playbooks.sourceType, [...catalogSources]),
        scope
          ? or(
              eq(playbooks.sourceType, 'built_in'),
              eq(playbooks.workspaceId, scope.workspaceId),
            )
          : eq(playbooks.sourceType, 'built_in'),
      ),
      undefined,
      scope,
    )
    return rows[0] ?? null
  }

  private async selectRows(
    predicate: ReturnType<typeof and>,
    q?: string,
    scope?: PlaybookCatalogScope,
  ): Promise<readonly PersistedPlaybookVersionRow[]> {
    const rows = await getDatabase()
      .select({
        playbookId: playbooks.id,
        slug: playbooks.slug,
        source: playbooks.sourceType,
        versionId: playbookVersions.id,
        version: playbookVersions.semanticVersion,
        lifecycle: playbookVersions.lifecycle,
        title: playbookVersions.title,
        summary: playbookVersions.summary,
        category: playbookVersions.category,
        riskTier: playbookVersions.riskTier,
        digest: playbookVersions.contentDigest,
        manifest: playbookVersions.packageJson,
        template: playbookVersions.templateText,
        publishedAt: playbookVersions.publishedAt,
        searchMatches: q
          ? sql<boolean>`${playbookVersions.searchDocument} @@ websearch_to_tsquery('simple', ${q})`
          : sql<boolean>`true`,
        favorite: scope?.userId
          ? sql<boolean>`exists (
              select 1 from favorites f
              where f.workspace_id = ${scope.workspaceId}
                and f.user_id = ${scope.userId}
                and f.playbook_id = ${playbooks.id}
            )`
          : sql<boolean>`false`,
      })
      .from(playbooks)
      .innerJoin(
        playbookVersions,
        eq(playbookVersions.playbookId, playbooks.id),
      )
      .where(predicate)
      .orderBy(
        asc(playbooks.slug),
        asc(playbookVersions.semanticVersion),
        asc(playbookVersions.id),
      )
    return rows.map((row) => ({
      ...row,
      publishedAt: row.publishedAt!,
    }))
  }
}

export class DrizzlePlaybookCatalog {
  constructor(
    private readonly rows: PlaybookCatalogRowSource = new DrizzlePlaybookCatalogRowSource(),
  ) {}

  async list(
    query: PlaybookCatalogQuery = {},
    scope?: PlaybookCatalogScope,
  ): Promise<PlaybookCatalogSummary[]> {
    return sortSummaries(
      selectForCatalog(await this.rows.listPublished(query, scope), query)
        .filter((row) => matchesQuery(row, query))
        .map((row) => summary(row, query.q)),
      query.sort,
    )
  }

  async findBySlug(
    slug: string,
    source?: PlaybookSource,
    scope?: PlaybookCatalogScope,
  ): Promise<PlaybookCatalogDetail | null> {
    const rows = [
      ...(await this.rows.listPublishedBySlug(slug, source, scope)),
    ].sort(compareRowsNewestFirst)
    if (rows.length === 0) return null
    const current = selectRecommended(rows)[0] ?? rows[0]!
    const identity = rows[0]!
    if (!isSource(identity.source))
      throw new Error(`Invalid persisted catalog source: ${identity.source}`)
    return {
      id: identity.playbookId,
      slug: identity.slug,
      source: identity.source,
      favorite: identity.favorite === true,
      current: safeVersion(current),
      versions: rows.map((row) => {
        if (!isLifecycle(row.lifecycle))
          throw new Error(`Invalid persisted lifecycle: ${row.lifecycle}`)
        return {
          version: row.version,
          lifecycle: row.lifecycle,
          publishedAt: row.publishedAt,
          digest: row.digest,
        }
      }),
    }
  }

  async findVersionBySlug(
    slug: string,
    version: string,
    source?: PlaybookSource,
    scope?: PlaybookCatalogScope,
  ): Promise<SafePlaybookVersionProjection | null> {
    const row = await this.rows.findPublishedVersion(
      slug,
      version,
      source,
      scope,
    )
    return row ? safeVersion(row) : null
  }

  async listBuiltIns(): Promise<PersistedPlaybookSummary[]> {
    return (await this.list({ source: ['built_in'] })).map((item) => ({
      slug: item.slug,
      title: item.title,
      version: item.currentVersion,
      lifecycle: item.lifecycle,
      category: item.category,
      riskTier: item.riskTier,
      summary: item.summary,
      digest: item.digest,
    }))
  }

  async findBuiltInBySlug(
    slug: string,
  ): Promise<PersistedPlaybookSummary | null> {
    const currentRow = selectRecommended(
      await this.rows.listPublishedBySlug(slug, 'built_in'),
    )[0]
    if (!currentRow) return null
    const current = summary(currentRow)
    return {
      slug: current.slug,
      title: current.title,
      version: current.currentVersion,
      lifecycle: current.lifecycle,
      category: current.category,
      riskTier: current.riskTier,
      summary: current.summary,
      digest: current.digest,
    }
  }
}
