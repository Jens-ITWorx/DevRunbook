import {
  DrizzlePlaybookCatalog,
  type PlaybookCatalogDetail,
  type PlaybookCatalogQuery,
  type PlaybookCatalogScope,
  type PlaybookCatalogSummary,
  type SafePlaybookVersionProjection,
} from '@devrunbook/db'

export function getBuiltInPlaybooks() {
  return new DrizzlePlaybookCatalog().listBuiltIns()
}

export function getBuiltInPlaybook(slug: string) {
  return new DrizzlePlaybookCatalog().findBuiltInBySlug(slug)
}

export function searchPlaybooks(
  query: PlaybookCatalogQuery,
  scope?: PlaybookCatalogScope,
): Promise<PlaybookCatalogSummary[]> {
  return new DrizzlePlaybookCatalog().list(query, scope)
}

export function getPlaybookDetail(
  slug: string,
  scope?: PlaybookCatalogScope,
): Promise<PlaybookCatalogDetail | null> {
  return new DrizzlePlaybookCatalog().findBySlug(slug, undefined, scope)
}

export function getPlaybookVersion(
  slug: string,
  version: string,
  scope?: PlaybookCatalogScope,
): Promise<SafePlaybookVersionProjection | null> {
  return new DrizzlePlaybookCatalog().findVersionBySlug(
    slug,
    version,
    undefined,
    scope,
  )
}
