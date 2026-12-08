import { DomainError } from '@devrunbook/domain'
import { and, asc, eq } from 'drizzle-orm'
import { createHash } from 'node:crypto'

import { getDatabase } from '../index'
import { playbookPackageFiles, playbooks, playbookVersions } from '../schema'

type Database = ReturnType<typeof getDatabase>

export const MAX_PLAYBOOK_PACKAGE_FILES = 500
export const MAX_PLAYBOOK_PACKAGE_FILE_BYTES = 5 * 1024 * 1024

export const PLAYBOOK_PACKAGE_FILE_ROLES = [
  'manifest',
  'template',
  'partial',
  'documentation',
  'changelog',
  'example',
  'evaluation',
  'resource',
  'run-pack-resource',
] as const

export type PlaybookPackageFileRole =
  (typeof PLAYBOOK_PACKAGE_FILE_ROLES)[number]

export interface PlaybookPackageFileInput {
  readonly path: string
  readonly role: PlaybookPackageFileRole
  readonly content: Buffer
  readonly sizeBytes: number
  readonly sha256: string
}

export interface StoredPlaybookPackageFile extends PlaybookPackageFileInput {
  readonly id: string
  readonly playbookVersionId: string
  readonly createdAt: string
}

export interface ReplaceDraftPackageFilesRequest {
  readonly workspaceId: string
  readonly playbookVersionId: string
  readonly files: readonly PlaybookPackageFileInput[]
  readonly expected: {
    readonly draftRevision: number
    readonly draftDigest: string
  }
  readonly draftDigest: string
  readonly draftValidation: Readonly<Record<string, unknown>>
}

export interface ReplaceDraftPackageFilesResult {
  readonly draftRevision: number
  readonly draftDigest: string
  readonly files: readonly StoredPlaybookPackageFile[]
}

const digestPattern = /^[0-9a-f]{64}$/u
const roles = new Set<string>(PLAYBOOK_PACKAGE_FILE_ROLES)

function invalidFile(
  message: string,
  details?: Record<string, unknown>,
): never {
  throw new DomainError('playbook_package_file_invalid', message, details)
}

export function validatePlaybookPackageFiles(
  files: readonly PlaybookPackageFileInput[],
): void {
  if (files.length > MAX_PLAYBOOK_PACKAGE_FILES) {
    invalidFile('A playbook package cannot contain more than 500 files')
  }
  const paths = new Set<string>()
  for (const file of files) {
    const segments = file.path.split('/')
    if (
      file.path.length < 1 ||
      file.path.length > 512 ||
      file.path !== file.path.trim() ||
      file.path !== file.path.normalize('NFC') ||
      file.path.startsWith('/') ||
      file.path.includes('\\') ||
      segments.some(
        (segment) =>
          segment.length === 0 || segment === '.' || segment === '..',
      )
    ) {
      invalidFile('Package file path must be a normalized safe relative path', {
        path: file.path,
      })
    }
    if (paths.has(file.path)) {
      invalidFile('Package file paths must be unique', { path: file.path })
    }
    paths.add(file.path)
    if (!roles.has(file.role)) {
      invalidFile('Package file role is unsupported', {
        path: file.path,
        role: file.role,
      })
    }
    if (
      !Number.isSafeInteger(file.sizeBytes) ||
      file.sizeBytes < 0 ||
      file.sizeBytes > MAX_PLAYBOOK_PACKAGE_FILE_BYTES ||
      file.content.byteLength !== file.sizeBytes
    ) {
      invalidFile('Package file size is invalid', { path: file.path })
    }
    const actualDigest = createHash('sha256').update(file.content).digest('hex')
    if (!digestPattern.test(file.sha256) || file.sha256 !== actualDigest) {
      invalidFile('Package file SHA-256 does not match its content', {
        path: file.path,
      })
    }
  }
}

function mapFile(
  row: typeof playbookPackageFiles.$inferSelect,
): StoredPlaybookPackageFile {
  return {
    id: row.id,
    playbookVersionId: row.playbookVersionId,
    path: row.path,
    role: row.role as PlaybookPackageFileRole,
    content: Buffer.from(row.content),
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    createdAt: row.createdAt.toISOString(),
  }
}

export class DrizzlePlaybookPackageFileStore {
  constructor(private readonly database: Database = getDatabase()) {}

  async listForWorkspaceVersion(
    workspaceId: string,
    playbookVersionId: string,
  ): Promise<readonly StoredPlaybookPackageFile[] | null> {
    const [visible] = await this.database
      .select({ id: playbookVersions.id })
      .from(playbookVersions)
      .innerJoin(playbooks, eq(playbooks.id, playbookVersions.playbookId))
      .where(
        and(
          eq(playbooks.workspaceId, workspaceId),
          eq(playbookVersions.id, playbookVersionId),
        ),
      )
      .limit(1)
    if (!visible) return null
    const rows = await this.database
      .select()
      .from(playbookPackageFiles)
      .where(eq(playbookPackageFiles.playbookVersionId, playbookVersionId))
      .orderBy(asc(playbookPackageFiles.path))
    return rows.map(mapFile)
  }

  replaceDraftFiles(
    request: ReplaceDraftPackageFilesRequest,
  ): Promise<ReplaceDraftPackageFilesResult | null> {
    validatePlaybookPackageFiles(request.files)
    const validatedFiles = request.files.map((file) => ({
      ...file,
      content: Buffer.from(file.content),
    }))
    if (!digestPattern.test(request.draftDigest)) {
      throw new DomainError(
        'playbook_draft_digest_invalid',
        'Draft digest must be a lowercase SHA-256 value',
      )
    }
    if (
      !request.draftValidation ||
      Array.isArray(request.draftValidation) ||
      typeof request.draftValidation !== 'object'
    ) {
      throw new DomainError(
        'playbook_draft_validation_invalid',
        'Draft validation result must be an object',
      )
    }

    return this.database.transaction(async (transaction) => {
      const [version] = await transaction
        .select({
          id: playbookVersions.id,
          publishedAt: playbookVersions.publishedAt,
          draftRevision: playbookVersions.draftRevision,
          draftDigest: playbookVersions.draftDigest,
        })
        .from(playbookVersions)
        .innerJoin(playbooks, eq(playbooks.id, playbookVersions.playbookId))
        .where(
          and(
            eq(playbooks.workspaceId, request.workspaceId),
            eq(playbookVersions.id, request.playbookVersionId),
          ),
        )
        .for('update')
        .limit(1)
      if (!version) return null
      if (version.publishedAt) {
        throw new DomainError(
          'published_playbook_immutable',
          'Published playbook package files cannot be changed',
        )
      }
      if (
        version.draftRevision !== request.expected.draftRevision ||
        version.draftDigest !== request.expected.draftDigest
      ) {
        throw new DomainError(
          'playbook_draft_conflict',
          'Playbook draft changed since it was read',
          {
            currentDraftRevision: version.draftRevision,
            currentDraftDigest: version.draftDigest,
          },
        )
      }

      await transaction
        .delete(playbookPackageFiles)
        .where(
          eq(playbookPackageFiles.playbookVersionId, request.playbookVersionId),
        )
      const inserted =
        validatedFiles.length === 0
          ? []
          : await transaction
              .insert(playbookPackageFiles)
              .values(
                validatedFiles.map((file) => ({
                  playbookVersionId: request.playbookVersionId,
                  path: file.path,
                  role: file.role,
                  content: file.content,
                  sizeBytes: file.sizeBytes,
                  sha256: file.sha256,
                })),
              )
              .returning()
      const draftRevision = version.draftRevision + 1
      await transaction
        .update(playbookVersions)
        .set({
          draftRevision,
          draftDigest: request.draftDigest,
          draftValidationJson: request.draftValidation,
        })
        .where(eq(playbookVersions.id, version.id))
      return {
        draftRevision,
        draftDigest: request.draftDigest,
        files: inserted
          .map(mapFile)
          .sort((left, right) =>
            Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)),
          ),
      }
    })
  }
}
