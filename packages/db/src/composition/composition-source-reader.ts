import type {
  CompositionPlaybookVersion,
  CompositionRepositoryProfileRevision,
  CompositionSourceReader,
} from '@devrunbook/application'
import {
  validateRepositoryProfile,
  type RepositoryProfile,
} from '@devrunbook/repository-intel'
import { and, eq, inArray, isNotNull, or } from 'drizzle-orm'

import { getDatabase } from '../index'
import {
  DrizzlePlaybookCatalog,
  type PlaybookCatalogScope,
  type PlaybookSource,
  type SafePlaybookVersionProjection,
} from '../playbooks/playbook-catalog'
import {
  playbooks,
  playbookVersions,
  repositories,
  repositoryProfileRevisions,
} from '../schema'

type Database = ReturnType<typeof getDatabase>
type RevisionRow = typeof repositoryProfileRevisions.$inferSelect

export interface CompositionPlaybookCatalog {
  findVersionBySlug(
    slug: string,
    version: string,
    source?: PlaybookSource,
    scope?: PlaybookCatalogScope,
  ): Promise<SafePlaybookVersionProjection | null>
}

export interface CompositionProfileRevisionRowSource {
  findRevisionForWorkspace(
    workspaceId: string,
    revisionId: string,
  ): Promise<RevisionRow | null>
}

export interface CompositionPlaybookVersionIdentityRowSource {
  findPublishedIdentityForWorkspace(
    workspaceId: string,
    versionId: string,
  ): Promise<{ readonly slug: string; readonly version: string } | null>
}

export class DrizzleCompositionPlaybookVersionIdentityRowSource implements CompositionPlaybookVersionIdentityRowSource {
  constructor(private readonly database: Database = getDatabase()) {}

  async findPublishedIdentityForWorkspace(
    workspaceId: string,
    versionId: string,
  ): Promise<{ readonly slug: string; readonly version: string } | null> {
    const [row] = await this.database
      .select({
        slug: playbooks.slug,
        version: playbookVersions.semanticVersion,
      })
      .from(playbookVersions)
      .innerJoin(playbooks, eq(playbookVersions.playbookId, playbooks.id))
      .where(
        and(
          eq(playbookVersions.id, versionId),
          isNotNull(playbookVersions.publishedAt),
          inArray(playbooks.sourceType, ['built_in', 'private', 'imported']),
          or(
            eq(playbooks.sourceType, 'built_in'),
            eq(playbooks.workspaceId, workspaceId),
          ),
        ),
      )
      .limit(1)
    return row ?? null
  }
}

export class DrizzleCompositionProfileRevisionRowSource implements CompositionProfileRevisionRowSource {
  constructor(private readonly database: Database = getDatabase()) {}

  async findRevisionForWorkspace(
    workspaceId: string,
    revisionId: string,
  ): Promise<RevisionRow | null> {
    const [row] = await this.database
      .select({ revision: repositoryProfileRevisions })
      .from(repositoryProfileRevisions)
      .innerJoin(
        repositories,
        eq(repositoryProfileRevisions.repositoryId, repositories.id),
      )
      .where(
        and(
          eq(repositoryProfileRevisions.id, revisionId),
          eq(repositories.workspaceId, workspaceId),
        ),
      )
      .limit(1)
    return row?.revision ?? null
  }
}

function profileRevision(
  row: RevisionRow,
): CompositionRepositoryProfileRevision {
  const validation = validateRepositoryProfile(row.profileJson)
  if (
    !validation.valid ||
    validation.contentDigest !== row.contentDigest ||
    validation.profile.metadata.contentDigest !== row.contentDigest ||
    validation.profile.metadata.revision !== row.revisionNumber
  ) {
    throw new Error(
      'Stored composition repository profile failed integrity validation',
    )
  }
  return {
    id: row.id,
    repositoryId: row.repositoryId,
    revisionNumber: row.revisionNumber,
    contentDigest: row.contentDigest,
    profile: validation.profile as RepositoryProfile,
  }
}

export class DrizzleCompositionSourceReader implements CompositionSourceReader {
  constructor(
    private readonly playbookCatalog: CompositionPlaybookCatalog = new DrizzlePlaybookCatalog(),
    private readonly profileRows: CompositionProfileRevisionRowSource = new DrizzleCompositionProfileRevisionRowSource(),
    private readonly playbookIdentities: CompositionPlaybookVersionIdentityRowSource = new DrizzleCompositionPlaybookVersionIdentityRowSource(),
  ) {}

  async findPublishedPlaybookVersion(
    workspaceId: string,
    slug: string,
    version: string,
  ): Promise<CompositionPlaybookVersion | null> {
    const found = await this.playbookCatalog.findVersionBySlug(
      slug,
      version,
      undefined,
      { workspaceId },
    )
    return found
      ? {
          id: found.id,
          slug,
          version: found.version,
          digest: found.digest,
          lifecycle: found.lifecycle,
          manifest: found.manifest,
          template: found.template,
        }
      : null
  }

  async findRepositoryProfileRevision(
    workspaceId: string,
    revisionId: string,
  ): Promise<CompositionRepositoryProfileRevision | null> {
    const row = await this.profileRows.findRevisionForWorkspace(
      workspaceId,
      revisionId,
    )
    return row ? profileRevision(row) : null
  }

  /** Resolves a persisted draft reference without trusting client slug/version. */
  async findPublishedPlaybookVersionById(
    workspaceId: string,
    versionId: string,
  ): Promise<CompositionPlaybookVersion | null> {
    const identity =
      await this.playbookIdentities.findPublishedIdentityForWorkspace(
        workspaceId,
        versionId,
      )
    if (!identity) return null
    const version = await this.findPublishedPlaybookVersion(
      workspaceId,
      identity.slug,
      identity.version,
    )
    return version?.id === versionId ? version : null
  }
}
