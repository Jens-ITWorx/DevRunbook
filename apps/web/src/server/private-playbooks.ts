import { createHash } from 'node:crypto'

import {
  createNextPrivatePlaybookVersion,
  createPrivatePlaybookDraft,
  evaluatePrivatePlaybookStaticCase,
  getPrivatePlaybookDraft,
  listPrivatePlaybookDrafts,
  publishPrivatePlaybookVersion,
  reviewPrivatePlaybookDraft,
  updatePrivatePlaybookDraft,
  type ActorContext,
  type PrivatePlaybookDraftDependencies,
  type PrivatePlaybookLifecycle,
  type PrivatePlaybookPublicationStore,
  type PrivatePlaybookQualityStore,
  type QualityMatrix,
  type StaticEvaluationCase,
  type StaticEvaluationObservation,
  type ValidatedPrivatePlaybookFile,
  type ValidatedPrivatePlaybookPackage,
} from '@devrunbook/application'
import {
  exportPlaybookPackageArchive,
  importPlaybookPackageArchive,
  type ExportedPlaybookPackageArchive,
  type ImportedPlaybookPackageArchive,
} from '@devrunbook/artifacts'
import {
  validatePlaybookPackageArchiveFiles,
  validatePlaybookPackageFiles,
  type ImportedPlaybookRecord,
  type PlaybookPackageArchiveFileRecord,
  type PlaybookPackageFileRecord,
} from '@devrunbook/content'
import {
  DrizzlePrivatePlaybookDraftStore,
  DrizzlePrivatePlaybookPublicationStore,
  DrizzleWorkspaceAuthorizationLookup,
} from '@devrunbook/db'
import { parseDocument } from 'yaml'

const lifecycles = new Set<PrivatePlaybookLifecycle>([
  'draft',
  'reviewed',
  'validated',
  'battle-tested',
  'deprecated',
])
const riskTiers = new Set<ValidatedPrivatePlaybookPackage['riskTier']>([
  'low',
  'moderate',
  'high',
  'critical',
])

export interface PrivatePlaybookServerDependencies extends PrivatePlaybookDraftDependencies {
  readonly publication: PrivatePlaybookPublicationStore
  readonly quality: PrivatePlaybookQualityStore
  readonly importArchive: (
    archive: Uint8Array,
  ) => ImportedPlaybookPackageArchive
  readonly exportArchive: (
    files: readonly {
      path: string
      role: string
      content: string | Uint8Array
    }[],
  ) => ExportedPlaybookPackageArchive
  readonly validateArchiveFiles: (
    files: readonly PlaybookPackageArchiveFileRecord[],
  ) => Promise<ImportedPlaybookRecord>
  readonly validateFiles: (
    files: readonly PlaybookPackageFileRecord[],
  ) => Promise<ImportedPlaybookRecord>
}

function bytes(content: string | Uint8Array): Uint8Array {
  return typeof content === 'string'
    ? new TextEncoder().encode(content)
    : content.slice()
}

function mediaType(path: string): string {
  if (/\.ya?ml$/iu.test(path)) return 'application/yaml'
  if (/\.md$/iu.test(path)) return 'text/markdown'
  if (/\.json$/iu.test(path)) return 'application/json'
  if (/\.(?:csv|toml|tsv|txt|xml)$/iu.test(path)) return 'text/plain'
  return 'application/octet-stream'
}

function lifecycle(value: string): PrivatePlaybookLifecycle {
  if (!lifecycles.has(value as PrivatePlaybookLifecycle)) {
    throw new Error('Validated package returned an unsupported lifecycle')
  }
  return value as PrivatePlaybookLifecycle
}

function riskTier(value: string): ValidatedPrivatePlaybookPackage['riskTier'] {
  if (!riskTiers.has(value as ValidatedPrivatePlaybookPackage['riskTier'])) {
    throw new Error('Validated package returned an unsupported risk tier')
  }
  return value as ValidatedPrivatePlaybookPackage['riskTier']
}

function packageFile(
  path: string,
  role: ValidatedPrivatePlaybookFile['role'],
  content: string | Uint8Array,
  digest: boolean,
  exportByDefault: boolean,
): ValidatedPrivatePlaybookFile {
  const contentBytes = bytes(content)
  return {
    path,
    role,
    mediaType: mediaType(path),
    content: contentBytes,
    sizeBytes: contentBytes.byteLength,
    sha256: createHash('sha256').update(contentBytes).digest('hex'),
    digest,
    exportByDefault,
  }
}

export function packageFileForSemanticVersion(
  content: Uint8Array,
  role: ValidatedPrivatePlaybookFile['role'],
  semanticVersion: string,
): string | Uint8Array {
  if (role !== 'manifest' && role !== 'example' && role !== 'evaluation') {
    return content
  }
  const source = new TextDecoder('utf-8', { fatal: true }).decode(content)
  const document = parseDocument(source)
  if (document.errors.length > 0) {
    throw new Error('Stored playbook manifest could not be versioned')
  }
  if (role === 'manifest')
    document.setIn(['metadata', 'version'], semanticVersion)
  if (role === 'example')
    document.setIn(['playbook', 'version'], semanticVersion)
  if (role === 'evaluation')
    document.setIn(['spec', 'playbookVersion'], semanticVersion)
  return String(document)
}

export function mapValidatedArchivePackage(
  validated: ImportedPlaybookRecord,
  archive: ImportedPlaybookPackageArchive,
  importedLifecycle?: 'draft',
): ValidatedPrivatePlaybookPackage {
  const manifest = archive.files.find((file) => file.path === 'playbook.yaml')
  if (!manifest) throw new Error('Validated package manifest is missing')
  const files: ValidatedPrivatePlaybookFile[] = [
    packageFile('playbook.yaml', 'manifest', manifest.content, false, true),
    ...validated.files.map((file) =>
      packageFile(
        file.path,
        file.role as ValidatedPrivatePlaybookFile['role'],
        file.content,
        file.digest,
        file.exportByDefault,
      ),
    ),
  ]
  files.sort((left, right) =>
    Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)),
  )
  return {
    logicalId: validated.logicalId,
    slug: validated.slug,
    semanticVersion: validated.semanticVersion,
    lifecycle: importedLifecycle ?? lifecycle(validated.lifecycle),
    packageApiVersion: validated.packageApiVersion,
    title: validated.title,
    summary: validated.summary,
    category: validated.category,
    riskTier: riskTier(validated.riskTier),
    packageJson: validated.packageJson,
    templateText: validated.templateText,
    contentDigest: validated.contentDigest,
    searchText: validated.searchProjection.searchText,
    files,
  }
}

export function createPrivatePlaybookServer(
  overrides: Partial<PrivatePlaybookServerDependencies> = {},
) {
  const productionPersistence =
    overrides.publication && overrides.quality
      ? undefined
      : new DrizzlePrivatePlaybookPublicationStore()
  const publication = overrides.publication ?? productionPersistence!
  const quality = overrides.quality ?? productionPersistence!
  const dependencies: PrivatePlaybookServerDependencies = {
    authorization:
      overrides.authorization ?? new DrizzleWorkspaceAuthorizationLookup(),
    store: overrides.store ?? new DrizzlePrivatePlaybookDraftStore(),
    publication,
    quality,
    now: overrides.now ?? (() => new Date()),
    importArchive: overrides.importArchive ?? importPlaybookPackageArchive,
    exportArchive: overrides.exportArchive ?? exportPlaybookPackageArchive,
    validateArchiveFiles:
      overrides.validateArchiveFiles ?? validatePlaybookPackageArchiveFiles,
    validateFiles: overrides.validateFiles ?? validatePlaybookPackageFiles,
  }
  const request = (actor: ActorContext) => ({
    actor: { userId: actor.userId },
    workspaceId: actor.workspaceId,
  })

  async function validateArchive(archiveBytes: Uint8Array) {
    const archive = dependencies.importArchive(archiveBytes)
    const validated = await dependencies.validateArchiveFiles(archive.files)
    return { archive, validated }
  }

  function publish(
    actor: ActorContext,
    versionId: string,
    expectedEtag: string,
    lifecycleValue: 'reviewed' | 'validated' | 'deprecated',
  ) {
    return publishPrivatePlaybookVersion(
      {
        authorization: dependencies.authorization,
        store: dependencies.publication,
        now: dependencies.now,
      },
      {
        ...request(actor),
        versionId,
        expectedEtag,
        lifecycle: lifecycleValue,
      },
    )
  }

  return {
    list(actor: ActorContext) {
      return listPrivatePlaybookDrafts(dependencies, request(actor))
    },
    get(actor: ActorContext, versionId: string) {
      return getPrivatePlaybookDraft(dependencies, {
        ...request(actor),
        versionId,
      })
    },
    async qualityEvidence(actor: ActorContext, versionId: string) {
      await getPrivatePlaybookDraft(dependencies, {
        ...request(actor),
        versionId,
      })
      const candidate = await dependencies.publication.findPublicationCandidate(
        actor.workspaceId,
        versionId,
      )
      if (!candidate)
        throw Object.assign(new Error('Private playbook not found'), {
          code: 'private_playbook_not_found',
        })
      return candidate.evidence
    },
    async import(actor: ActorContext, archiveBytes: Uint8Array) {
      const { archive, validated } = await validateArchive(archiveBytes)
      const result = await createPrivatePlaybookDraft(dependencies, {
        ...request(actor),
        package: mapValidatedArchivePackage(validated, archive, 'draft'),
      })
      return { ...result, archiveSha256: archive.sha256 }
    },
    async update(
      actor: ActorContext,
      versionId: string,
      expectedEtag: string,
      archiveBytes: Uint8Array,
    ) {
      const { archive, validated } = await validateArchive(archiveBytes)
      const result = await updatePrivatePlaybookDraft(dependencies, {
        ...request(actor),
        versionId,
        expectedEtag,
        package: mapValidatedArchivePackage(validated, archive, 'draft'),
      })
      return { ...result, archiveSha256: archive.sha256 }
    },
    async updateFiles(
      actor: ActorContext,
      versionId: string,
      expectedEtag: string,
      files: readonly PlaybookPackageFileRecord[],
    ) {
      const validated = await dependencies.validateFiles(files)
      const archive = {
        sha256: validated.contentDigest,
        files: files.map((file) => ({
          path: file.path,
          content: bytes(file.content),
        })),
      }
      const result = await updatePrivatePlaybookDraft(dependencies, {
        ...request(actor),
        versionId,
        expectedEtag,
        package: mapValidatedArchivePackage(validated, archive, 'draft'),
      })
      return { ...result, packageDigest: validated.contentDigest }
    },
    async export(actor: ActorContext, versionId: string) {
      const { draft } = await getPrivatePlaybookDraft(dependencies, {
        ...request(actor),
        versionId,
      })
      return dependencies.exportArchive(
        draft.files.map((file) => ({
          path: file.path,
          role: file.role,
          content: file.content,
        })),
      )
    },
    review(
      actor: ActorContext,
      versionId: string,
      expectedEtag: string,
      input: {
        readonly limitationsDocumented: boolean
        readonly unresolvedSafetyRegression: boolean
        readonly note: string
      },
    ) {
      return reviewPrivatePlaybookDraft(
        {
          authorization: dependencies.authorization,
          drafts: dependencies.store,
          quality: dependencies.quality,
          now: dependencies.now,
        },
        { ...request(actor), versionId, expectedEtag, ...input },
      )
    },
    evaluate(
      actor: ActorContext,
      versionId: string,
      expectedEtag: string,
      input: {
        readonly evaluationCase: StaticEvaluationCase
        readonly observation: StaticEvaluationObservation
        readonly dimensions: QualityMatrix
        readonly environment: Readonly<Record<string, unknown>>
      },
    ) {
      return evaluatePrivatePlaybookStaticCase(
        {
          authorization: dependencies.authorization,
          drafts: dependencies.store,
          quality: dependencies.quality,
          now: dependencies.now,
        },
        { ...request(actor), versionId, expectedEtag, ...input },
      )
    },
    publish,
    async publishByIdentity(
      actor: ActorContext,
      playbookId: string,
      semanticVersion: string,
      expectedEtag: string,
      lifecycleValue: 'reviewed' | 'validated' | 'deprecated',
    ) {
      const versions = await listPrivatePlaybookDrafts(
        dependencies,
        request(actor),
      )
      const match = versions.find(
        (item) =>
          item.playbookId === playbookId &&
          item.semanticVersion === semanticVersion,
      )
      if (!match)
        throw Object.assign(new Error('Private playbook not found'), {
          code: 'private_playbook_not_found',
        })
      return publish(actor, match.versionId, expectedEtag, lifecycleValue)
    },
    async nextVersion(
      actor: ActorContext,
      sourceVersionId: string,
      semanticVersion: string,
    ) {
      const created = await createNextPrivatePlaybookVersion(
        {
          authorization: dependencies.authorization,
          store: dependencies.publication,
          now: dependencies.now,
        },
        { ...request(actor), sourceVersionId, semanticVersion },
      )
      const versionedFiles = created.draft.files.map((file) => ({
        path: file.path,
        role: file.role,
        content: packageFileForSemanticVersion(
          file.content,
          file.role,
          semanticVersion,
        ),
      }))
      return updatePrivatePlaybookDraft(dependencies, {
        ...request(actor),
        versionId: created.draft.versionId,
        expectedEtag: created.etag,
        package: mapValidatedArchivePackage(
          await dependencies.validateFiles(versionedFiles),
          {
            sha256: created.draft.draftDigest,
            files: versionedFiles.map((file) => ({
              path: file.path,
              content: bytes(file.content),
            })),
          },
          'draft',
        ),
      })
    },
  }
}

export type PrivatePlaybookServer = ReturnType<
  typeof createPrivatePlaybookServer
>

let productionServer: PrivatePlaybookServer | undefined

export function getPrivatePlaybookServer(): PrivatePlaybookServer {
  productionServer ??= createPrivatePlaybookServer()
  return productionServer
}
