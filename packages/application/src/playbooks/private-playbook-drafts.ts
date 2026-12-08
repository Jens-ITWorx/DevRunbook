import { createHash } from 'node:crypto'

import { DomainError } from '@devrunbook/domain'

import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
  type WorkspaceAuthorizationLookup,
} from '../auth/workspace-authorization'

const sha256Pattern = /^[a-f0-9]{64}$/u
const semverPattern =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u
const maximumPackageFiles = 201
const maximumFileBytes = 1024 * 1024
const maximumPackageBytes = 10 * 1024 * 1024

export type PrivatePlaybookLifecycle =
  'draft' | 'reviewed' | 'validated' | 'battle-tested' | 'deprecated'

export type PlaybookPackageFileRole =
  | 'manifest'
  | 'template'
  | 'partial'
  | 'documentation'
  | 'changelog'
  | 'example'
  | 'evaluation'
  | 'resource'
  | 'run-pack-resource'

export interface ValidatedPrivatePlaybookFile {
  readonly path: string
  readonly role: PlaybookPackageFileRole
  readonly mediaType: string
  readonly content: Uint8Array
  readonly sizeBytes: number
  readonly sha256: string
  readonly digest: boolean
  readonly exportByDefault: boolean
}

export interface ValidatedPrivatePlaybookPackage {
  readonly logicalId: string
  readonly slug: string
  readonly semanticVersion: string
  readonly lifecycle: PrivatePlaybookLifecycle
  readonly packageApiVersion: string
  readonly title: string
  readonly summary: string
  readonly category: string
  readonly riskTier: 'low' | 'moderate' | 'high' | 'critical'
  readonly packageJson: unknown
  readonly templateText: string
  readonly contentDigest: string
  readonly searchText: string
  readonly files: readonly ValidatedPrivatePlaybookFile[]
}

export interface PrivatePlaybookDraftSummary {
  readonly playbookId: string
  readonly versionId: string
  readonly slug: string
  readonly semanticVersion: string
  readonly title: string
  readonly lifecycle: PrivatePlaybookLifecycle
  readonly draftRevision: number
  readonly draftDigest: string
  readonly publishedAt: string | null
  readonly updatedAt: string
}

export interface PrivatePlaybookDraft extends PrivatePlaybookDraftSummary {
  readonly logicalId: string
  readonly packageApiVersion: string
  readonly summary: string
  readonly category: string
  readonly riskTier: 'low' | 'moderate' | 'high' | 'critical'
  readonly packageJson: unknown
  readonly templateText: string
  readonly files: readonly ValidatedPrivatePlaybookFile[]
}

export interface PrivatePlaybookDraftStore {
  listDraftsForWorkspace(
    workspaceId: string,
  ): Promise<readonly PrivatePlaybookDraftSummary[]>
  findVersionForWorkspace(
    workspaceId: string,
    versionId: string,
  ): Promise<PrivatePlaybookDraft | null>
  createDraft(request: {
    readonly workspaceId: string
    readonly createdBy: string
    readonly namespace: string
    readonly package: ValidatedPrivatePlaybookPackage
    readonly now: Date
  }): Promise<PrivatePlaybookDraft>
  replaceDraft(request: {
    readonly workspaceId: string
    readonly versionId: string
    readonly updatedBy: string
    readonly expectedRevision: number
    readonly expectedDigest: string
    readonly package: ValidatedPrivatePlaybookPackage
    readonly now: Date
  }): Promise<PrivatePlaybookDraft | null>
}

export interface PrivatePlaybookDraftDependencies {
  readonly authorization: WorkspaceAuthorizationLookup
  readonly store: PrivatePlaybookDraftStore
  readonly now: () => Date
}

export interface PrivatePlaybookActorRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
}

export interface GetPrivatePlaybookDraftRequest extends PrivatePlaybookActorRequest {
  readonly versionId: string
}

export interface UpdatePrivatePlaybookDraftRequest extends GetPrivatePlaybookDraftRequest {
  readonly expectedEtag: string
  readonly package: ValidatedPrivatePlaybookPackage
}

function invalid(path: string, message: string): never {
  throw new DomainError(
    'private_playbook_package_invalid',
    'Private playbook package is invalid',
    {
      issues: [
        {
          path,
          code: 'invalid',
          message,
          remediation: message,
        },
      ],
    },
  )
}

function requiredText(value: string, path: string, maximum: number): string {
  const normalized = value.trim()
  if (
    normalized.length === 0 ||
    normalized.length > maximum ||
    [...normalized].some((character) => character.charCodeAt(0) < 0x20)
  ) {
    invalid(path, `Use 1 to ${maximum} printable characters.`)
  }
  return normalized
}

function requiredMultilineText(
  value: string,
  path: string,
  maximum: number,
): string {
  if (
    value.trim().length === 0 ||
    value.length > maximum ||
    [...value].some((character) => {
      const code = character.charCodeAt(0)
      return code < 0x20 && character !== '\n' && character !== '\t'
    })
  ) {
    invalid(path, `Use 1 to ${maximum} UTF-8 text characters.`)
  }
  return value
}

function validatedPackage(
  value: ValidatedPrivatePlaybookPackage,
): ValidatedPrivatePlaybookPackage {
  const logicalId = requiredText(value.logicalId, '/metadata/id', 160)
  const slug = requiredText(value.slug, '/metadata/slug', 120)
  if (!slugPattern.test(slug))
    invalid('/metadata/slug', 'Use a kebab-case slug.')
  if (!semverPattern.test(value.semanticVersion)) {
    invalid('/metadata/version', 'Use a valid Semantic Version.')
  }
  if (!sha256Pattern.test(value.contentDigest)) {
    invalid('/contentDigest', 'Use a lowercase SHA-256 package digest.')
  }
  if (value.files.length < 2 || value.files.length > maximumPackageFiles) {
    invalid(
      '/files',
      `Declare between 2 and ${maximumPackageFiles} package files.`,
    )
  }
  if (!value.files.some((file) => file.path === 'playbook.yaml')) {
    invalid('/files', 'Include playbook.yaml in the persisted file inventory.')
  }
  const paths = new Set<string>()
  let totalBytes = 0
  const files = value.files.map((file, index) => {
    const path = requiredText(file.path, `/files/${index}/path`, 500)
    if (
      path.startsWith('/') ||
      path.includes('\\') ||
      path
        .split('/')
        .some((part) => part === '' || part === '.' || part === '..')
    ) {
      invalid(`/files/${index}/path`, 'Use a normalized relative POSIX path.')
    }
    const collisionKey = path.toLowerCase()
    if (paths.has(collisionKey)) {
      invalid(
        `/files/${index}/path`,
        'Package paths must be unique ignoring case.',
      )
    }
    paths.add(collisionKey)
    if (
      !Number.isSafeInteger(file.sizeBytes) ||
      file.sizeBytes < 0 ||
      file.sizeBytes !== file.content.byteLength ||
      file.sizeBytes > maximumFileBytes
    ) {
      invalid(`/files/${index}/sizeBytes`, 'File size is invalid.')
    }
    if (!sha256Pattern.test(file.sha256)) {
      invalid(`/files/${index}/sha256`, 'Use a lowercase SHA-256 file digest.')
    }
    if (
      createHash('sha256').update(file.content).digest('hex') !== file.sha256
    ) {
      invalid(
        `/files/${index}/sha256`,
        'File digest must match the exact bytes.',
      )
    }
    totalBytes += file.sizeBytes
    return Object.freeze({ ...file, path, content: file.content.slice() })
  })
  if (totalBytes > maximumPackageBytes) {
    invalid('/files', 'Expanded package content exceeds 10 MiB.')
  }
  return Object.freeze({
    ...value,
    logicalId,
    slug,
    packageApiVersion: requiredText(value.packageApiVersion, '/apiVersion', 80),
    title: requiredText(value.title, '/metadata/title', 200),
    summary: requiredText(value.summary, '/metadata/summary', 500),
    category: requiredText(value.category, '/metadata/category', 100),
    templateText: requiredMultilineText(
      value.templateText,
      '/spec/template/main',
      2_097_152,
    ),
    searchText: requiredMultilineText(value.searchText, '/searchText', 65_536),
    files: Object.freeze(files),
  })
}

async function authorize(
  dependencies: PrivatePlaybookDraftDependencies,
  request: PrivatePlaybookActorRequest,
  action: 'read' | 'write',
): Promise<string> {
  const context = await authorizeWorkspaceAction(dependencies.authorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action,
  })
  return context.userId
}

function notFound(): never {
  throw new DomainError(
    'private_playbook_not_found',
    'Private playbook not found',
  )
}

export function formatPrivatePlaybookDraftEtag(
  revision: number,
  digest: string,
): string {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !sha256Pattern.test(digest)
  ) {
    throw new TypeError('Private playbook draft ETag input is invalid')
  }
  return `"playbook-draft:${revision}:${digest}"`
}

export function parsePrivatePlaybookDraftEtag(value: string): {
  readonly revision: number
  readonly digest: string
} {
  const match = /^"playbook-draft:([1-9]\d*):([a-f0-9]{64})"$/u.exec(value)
  const revision = match ? Number(match[1]) : Number.NaN
  if (!match || !Number.isSafeInteger(revision)) {
    throw new DomainError(
      'private_playbook_etag_invalid',
      'A valid current private playbook draft ETag is required',
    )
  }
  return { revision, digest: match[2]! }
}

export async function listPrivatePlaybookDrafts(
  dependencies: PrivatePlaybookDraftDependencies,
  request: PrivatePlaybookActorRequest,
): Promise<readonly PrivatePlaybookDraftSummary[]> {
  await authorize(dependencies, request, 'read')
  return dependencies.store.listDraftsForWorkspace(request.workspaceId)
}

export async function getPrivatePlaybookDraft(
  dependencies: PrivatePlaybookDraftDependencies,
  request: GetPrivatePlaybookDraftRequest,
): Promise<{ readonly draft: PrivatePlaybookDraft; readonly etag: string }> {
  await authorize(dependencies, request, 'read')
  const draft = await dependencies.store.findVersionForWorkspace(
    request.workspaceId,
    request.versionId,
  )
  if (!draft) notFound()
  return {
    draft,
    etag: formatPrivatePlaybookDraftEtag(
      draft.draftRevision,
      draft.draftDigest,
    ),
  }
}

export async function createPrivatePlaybookDraft(
  dependencies: PrivatePlaybookDraftDependencies,
  request: PrivatePlaybookActorRequest & {
    readonly package: ValidatedPrivatePlaybookPackage
  },
): Promise<{ readonly draft: PrivatePlaybookDraft; readonly etag: string }> {
  const createdBy = await authorize(dependencies, request, 'write')
  const packageValue = validatedPackage(request.package)
  if (packageValue.lifecycle !== 'draft') {
    invalid('/metadata/lifecycle', 'A new private version must start as draft.')
  }
  const draft = await dependencies.store.createDraft({
    workspaceId: request.workspaceId,
    createdBy,
    namespace: `private.${request.workspaceId}`,
    package: packageValue,
    now: dependencies.now(),
  })
  return {
    draft,
    etag: formatPrivatePlaybookDraftEtag(
      draft.draftRevision,
      draft.draftDigest,
    ),
  }
}

export async function updatePrivatePlaybookDraft(
  dependencies: PrivatePlaybookDraftDependencies,
  request: UpdatePrivatePlaybookDraftRequest,
): Promise<{ readonly draft: PrivatePlaybookDraft; readonly etag: string }> {
  const updatedBy = await authorize(dependencies, request, 'write')
  const expected = parsePrivatePlaybookDraftEtag(request.expectedEtag)
  const packageValue = validatedPackage(request.package)
  if (packageValue.lifecycle === 'battle-tested') {
    invalid(
      '/metadata/lifecycle',
      'Battle-tested requires separately governed operational evidence.',
    )
  }
  const draft = await dependencies.store.replaceDraft({
    workspaceId: request.workspaceId,
    versionId: request.versionId,
    updatedBy,
    expectedRevision: expected.revision,
    expectedDigest: expected.digest,
    package: packageValue,
    now: dependencies.now(),
  })
  if (!draft) notFound()
  if (draft.publishedAt !== null) {
    throw new DomainError(
      'private_playbook_published_immutable',
      'Published playbook versions cannot be edited',
    )
  }
  return {
    draft,
    etag: formatPrivatePlaybookDraftEtag(
      draft.draftRevision,
      draft.draftDigest,
    ),
  }
}
