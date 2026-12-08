import type {
  PrivatePlaybookDraft,
  PrivatePlaybookDraftStore,
  PrivatePlaybookDraftSummary,
  ValidatedPrivatePlaybookFile,
  ValidatedPrivatePlaybookPackage,
} from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import { and, asc, desc, eq, sql } from 'drizzle-orm'

import { getDatabase } from '../index'
import {
  auditEvents,
  playbookPackageFiles,
  playbooks,
  playbookVersions,
} from '../schema'
import { validatePlaybookPackageFiles } from './playbook-package-file-store'

type Database = ReturnType<typeof getDatabase>
type VersionRow = typeof playbookVersions.$inferSelect
type PlaybookRow = typeof playbooks.$inferSelect
type FileRow = typeof playbookPackageFiles.$inferSelect

interface FileMetadata {
  readonly mediaType: string
  readonly digest: boolean
  readonly exportByDefault: boolean
}

interface DraftValidationProjection extends Record<string, unknown> {
  readonly valid: true
  readonly issues: readonly never[]
  readonly persistence: {
    readonly privatePackageFileMetadata: Readonly<Record<string, FileMetadata>>
  }
}

interface JoinedVersionRow {
  readonly playbook: PlaybookRow
  readonly version: VersionRow
}

const lifecycles = new Set([
  'draft',
  'reviewed',
  'validated',
  'battle-tested',
  'deprecated',
])
const riskTiers = new Set(['low', 'moderate', 'high', 'critical'])

function persistenceProjection(
  files: readonly ValidatedPrivatePlaybookFile[],
): DraftValidationProjection {
  return {
    valid: true,
    issues: [],
    persistence: {
      privatePackageFileMetadata: Object.fromEntries(
        files.map((file) => [
          file.path,
          {
            mediaType: file.mediaType,
            digest: file.digest,
            exportByDefault: file.exportByDefault,
          },
        ]),
      ),
    },
  }
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function persistedFileMetadata(
  validation: unknown,
  path: string,
): FileMetadata | null {
  const root = object(validation)
  const persistence = object(root?.persistence)
  const metadata = object(persistence?.privatePackageFileMetadata)
  const value = object(metadata?.[path])
  return value &&
    typeof value.mediaType === 'string' &&
    typeof value.digest === 'boolean' &&
    typeof value.exportByDefault === 'boolean'
    ? {
        mediaType: value.mediaType,
        digest: value.digest,
        exportByDefault: value.exportByDefault,
      }
    : null
}

function fallbackMediaType(path: string): string {
  if (/\.ya?ml$/iu.test(path)) return 'application/yaml'
  if (/\.md$/iu.test(path)) return 'text/markdown'
  if (/\.json$/iu.test(path)) return 'application/json'
  if (/\.(?:csv|toml|tsv|txt|xml)$/iu.test(path)) return 'text/plain'
  return 'application/octet-stream'
}

function mapFile(
  row: FileRow,
  validation: unknown,
): ValidatedPrivatePlaybookFile {
  const metadata = persistedFileMetadata(validation, row.path)
  return {
    path: row.path,
    role: row.role as ValidatedPrivatePlaybookFile['role'],
    mediaType: metadata?.mediaType ?? fallbackMediaType(row.path),
    content: new Uint8Array(row.content),
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    digest: metadata?.digest ?? true,
    exportByDefault: metadata?.exportByDefault ?? true,
  }
}

function lifecycle(value: string): PrivatePlaybookDraft['lifecycle'] {
  if (!lifecycles.has(value)) {
    throw new Error(`Invalid persisted private playbook lifecycle: ${value}`)
  }
  return value as PrivatePlaybookDraft['lifecycle']
}

function riskTier(value: string): PrivatePlaybookDraft['riskTier'] {
  if (!riskTiers.has(value)) {
    throw new Error(`Invalid persisted private playbook risk tier: ${value}`)
  }
  return value as PrivatePlaybookDraft['riskTier']
}

function updatedAt(version: VersionRow, files: readonly FileRow[]): string {
  const latest = files.reduce(
    (current, file) =>
      file.createdAt.getTime() > current.getTime() ? file.createdAt : current,
    version.createdAt,
  )
  return latest.toISOString()
}

function mapSummary(row: JoinedVersionRow): PrivatePlaybookDraftSummary {
  return {
    playbookId: row.playbook.id,
    versionId: row.version.id,
    slug: row.playbook.slug,
    semanticVersion: row.version.semanticVersion,
    title: row.version.title,
    lifecycle: lifecycle(row.version.lifecycle),
    draftRevision: row.version.draftRevision,
    draftDigest: row.version.draftDigest,
    publishedAt: row.version.publishedAt?.toISOString() ?? null,
    updatedAt: row.playbook.updatedAt.toISOString(),
  }
}

function mapDraft(
  row: JoinedVersionRow,
  files: readonly FileRow[],
): PrivatePlaybookDraft {
  return {
    ...mapSummary(row),
    updatedAt: updatedAt(row.version, files),
    logicalId: row.playbook.logicalId,
    packageApiVersion: row.version.packageApiVersion,
    summary: row.version.summary,
    category: row.version.category,
    riskTier: riskTier(row.version.riskTier),
    packageJson: row.version.packageJson,
    templateText: row.version.templateText,
    files: [...files]
      .sort((left, right) =>
        Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)),
      )
      .map((file) => mapFile(file, row.version.draftValidationJson)),
  }
}

function fileValues(
  versionId: string,
  files: readonly ValidatedPrivatePlaybookFile[],
  now: Date,
) {
  return files.map((file) => ({
    playbookVersionId: versionId,
    path: file.path,
    role: file.role,
    content: Buffer.from(file.content),
    sizeBytes: file.sizeBytes,
    sha256: file.sha256,
    createdAt: now,
  }))
}

function validateFiles(files: readonly ValidatedPrivatePlaybookFile[]): void {
  if (files.length === 0) {
    throw new DomainError(
      'playbook_package_file_invalid',
      'A private playbook package must contain files',
    )
  }
  validatePlaybookPackageFiles(
    files.map((file) => ({
      path: file.path,
      role: file.role,
      content: Buffer.from(file.content),
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
    })),
  )
}

function conflict(error?: unknown): never {
  throw new DomainError(
    'private_playbook_draft_conflict',
    'A private playbook with this identity, slug or version already exists',
    error instanceof Error ? { cause: error.name } : undefined,
  )
}

function isUniqueViolation(error: unknown): boolean {
  let current = error
  const visited = new Set<unknown>()
  while (
    typeof current === 'object' &&
    current !== null &&
    !visited.has(current)
  ) {
    if ('code' in current && current.code === '23505') return true
    visited.add(current)
    current = 'cause' in current ? current.cause : null
  }
  return false
}

export class DrizzlePrivatePlaybookDraftStore implements PrivatePlaybookDraftStore {
  constructor(private readonly database: Database = getDatabase()) {}

  async listDraftsForWorkspace(
    workspaceId: string,
  ): Promise<readonly PrivatePlaybookDraftSummary[]> {
    const rows = await this.database
      .select({ playbook: playbooks, version: playbookVersions })
      .from(playbooks)
      .innerJoin(
        playbookVersions,
        eq(playbookVersions.playbookId, playbooks.id),
      )
      .where(
        and(
          eq(playbooks.workspaceId, workspaceId),
          eq(playbooks.sourceType, 'private'),
        ),
      )
      .orderBy(desc(playbookVersions.createdAt), asc(playbookVersions.id))
    return rows.map(mapSummary)
  }

  async findVersionForWorkspace(
    workspaceId: string,
    versionId: string,
  ): Promise<PrivatePlaybookDraft | null> {
    const [row] = await this.database
      .select({ playbook: playbooks, version: playbookVersions })
      .from(playbooks)
      .innerJoin(
        playbookVersions,
        eq(playbookVersions.playbookId, playbooks.id),
      )
      .where(
        and(
          eq(playbooks.workspaceId, workspaceId),
          eq(playbooks.sourceType, 'private'),
          eq(playbookVersions.id, versionId),
        ),
      )
      .limit(1)
    if (!row) return null
    const files = await this.database
      .select()
      .from(playbookPackageFiles)
      .where(eq(playbookPackageFiles.playbookVersionId, versionId))
      .orderBy(asc(playbookPackageFiles.path))
    return mapDraft(row, files)
  }

  async createDraft(request: {
    readonly workspaceId: string
    readonly createdBy: string
    readonly namespace: string
    readonly package: ValidatedPrivatePlaybookPackage
    readonly now: Date
  }): Promise<PrivatePlaybookDraft> {
    validateFiles(request.package.files)
    try {
      return await this.database.transaction(async (transaction) => {
        const [playbook] = await transaction
          .insert(playbooks)
          .values({
            workspaceId: request.workspaceId,
            logicalId: request.package.logicalId,
            slug: request.package.slug,
            namespace: request.namespace,
            sourceType: 'private',
            createdAt: request.now,
            updatedAt: request.now,
          })
          .returning()
        const [version] = await transaction
          .insert(playbookVersions)
          .values({
            playbookId: playbook!.id,
            semanticVersion: request.package.semanticVersion,
            lifecycle: request.package.lifecycle,
            packageApiVersion: request.package.packageApiVersion,
            title: request.package.title,
            summary: request.package.summary,
            category: request.package.category,
            riskTier: request.package.riskTier,
            packageJson: request.package.packageJson,
            templateText: request.package.templateText,
            contentDigest: request.package.contentDigest,
            draftRevision: 1,
            draftDigest: request.package.contentDigest,
            draftValidationJson: persistenceProjection(request.package.files),
            searchDocument: sql`to_tsvector('simple', ${request.package.searchText})`,
            createdBy: request.createdBy,
            createdAt: request.now,
          })
          .returning()
        const files = await transaction
          .insert(playbookPackageFiles)
          .values(fileValues(version!.id, request.package.files, request.now))
          .returning()
        await transaction.insert(auditEvents).values({
          occurredAt: request.now,
          actorUserId: request.createdBy,
          workspaceId: request.workspaceId,
          action: 'private_playbook.draft_created',
          resourceType: 'playbook_version',
          resourceId: version!.id,
          outcome: 'success',
          metadataJson: {
            playbookId: playbook!.id,
            draftRevision: 1,
            draftDigest: request.package.contentDigest,
          },
        })
        return mapDraft(
          { playbook: playbook!, version: version! },
          files.sort((left, right) =>
            Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)),
          ),
        )
      })
    } catch (error) {
      if (isUniqueViolation(error)) conflict(error)
      throw error
    }
  }

  async replaceDraft(request: {
    readonly workspaceId: string
    readonly versionId: string
    readonly updatedBy: string
    readonly expectedRevision: number
    readonly expectedDigest: string
    readonly package: ValidatedPrivatePlaybookPackage
    readonly now: Date
  }): Promise<PrivatePlaybookDraft | null> {
    validateFiles(request.package.files)
    try {
      return await this.database.transaction(async (transaction) => {
        const [row] = await transaction
          .select({ playbook: playbooks, version: playbookVersions })
          .from(playbooks)
          .innerJoin(
            playbookVersions,
            eq(playbookVersions.playbookId, playbooks.id),
          )
          .where(
            and(
              eq(playbooks.workspaceId, request.workspaceId),
              eq(playbooks.sourceType, 'private'),
              eq(playbookVersions.id, request.versionId),
            ),
          )
          .for('update')
          .limit(1)
        if (!row) return null
        if (row.version.publishedAt) {
          throw new DomainError(
            'private_playbook_published_immutable',
            'Published playbook versions cannot be edited',
          )
        }
        if (
          row.version.draftRevision !== request.expectedRevision ||
          row.version.draftDigest !== request.expectedDigest
        ) {
          conflict()
        }

        const [playbook] = await transaction
          .update(playbooks)
          .set({
            logicalId: request.package.logicalId,
            slug: request.package.slug,
            updatedAt: request.now,
          })
          .where(eq(playbooks.id, row.playbook.id))
          .returning()
        const [version] = await transaction
          .update(playbookVersions)
          .set({
            semanticVersion: request.package.semanticVersion,
            lifecycle: request.package.lifecycle,
            packageApiVersion: request.package.packageApiVersion,
            title: request.package.title,
            summary: request.package.summary,
            category: request.package.category,
            riskTier: request.package.riskTier,
            packageJson: request.package.packageJson,
            templateText: request.package.templateText,
            contentDigest: request.package.contentDigest,
            draftRevision: row.version.draftRevision + 1,
            draftDigest: request.package.contentDigest,
            draftValidationJson: persistenceProjection(request.package.files),
            searchDocument: sql`to_tsvector('simple', ${request.package.searchText})`,
          })
          .where(eq(playbookVersions.id, row.version.id))
          .returning()
        await transaction
          .delete(playbookPackageFiles)
          .where(eq(playbookPackageFiles.playbookVersionId, row.version.id))
        const files = await transaction
          .insert(playbookPackageFiles)
          .values(
            fileValues(row.version.id, request.package.files, request.now),
          )
          .returning()
        await transaction.insert(auditEvents).values({
          occurredAt: request.now,
          actorUserId: request.updatedBy,
          workspaceId: request.workspaceId,
          action: 'private_playbook.draft_replaced',
          resourceType: 'playbook_version',
          resourceId: row.version.id,
          outcome: 'success',
          metadataJson: {
            playbookId: row.playbook.id,
            previousDraftRevision: row.version.draftRevision,
            draftRevision: version!.draftRevision,
            draftDigest: request.package.contentDigest,
          },
        })
        return mapDraft(
          { playbook: playbook!, version: version! },
          files.sort((left, right) =>
            Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)),
          ),
        )
      })
    } catch (error) {
      if (isUniqueViolation(error)) conflict(error)
      throw error
    }
  }
}
