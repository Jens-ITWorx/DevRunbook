import { createHash } from 'node:crypto'

import { DomainError } from '@devrunbook/domain'

import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
  type WorkspaceAuthorizationLookup,
} from '../auth/workspace-authorization'

export const generatedArtifactTypes = [
  'prompt_text',
  'markdown',
  'run_pack_zip',
  'agents_suggestion',
  'support_bundle',
] as const

export type GeneratedArtifactType = (typeof generatedArtifactTypes)[number]

export interface GeneratedArtifactMetadata {
  readonly id: string
  readonly workspaceId: string
  readonly runId: string
  readonly artifactType: GeneratedArtifactType
  readonly storageKey: string
  readonly filename: string
  readonly mediaType: string
  readonly sizeBytes: bigint
  readonly sha256: string
  readonly expiresAt: string | null
  readonly createdAt: string
}

export interface StoreGeneratedArtifactResult {
  readonly artifact: GeneratedArtifactMetadata
  readonly created: boolean
}

export interface GeneratedArtifactMetadataStore {
  createIdempotently(
    artifact: GeneratedArtifactMetadata,
  ): Promise<StoreGeneratedArtifactResult>
  findByIdInWorkspace(
    id: string,
    workspaceId: string,
  ): Promise<GeneratedArtifactMetadata | null>
  listByRunInWorkspace(
    runId: string,
    workspaceId: string,
  ): Promise<readonly GeneratedArtifactMetadata[]>
}

export interface ImmutableArtifactStorage {
  putImmutable(
    storageKey: string,
    content: Uint8Array,
    sha256: string,
  ): Promise<{ readonly created: boolean }>
  read(storageKey: string): Promise<Uint8Array>
}

export interface CreateGeneratedArtifactRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
  readonly artifactId: string
  readonly runId: string
  readonly artifactType: GeneratedArtifactType
  readonly filename: string
  readonly mediaType: string
  readonly content: Uint8Array
  readonly expiresAt?: Date | null
}

export interface GeneratedArtifactDependencies {
  readonly authorization: WorkspaceAuthorizationLookup
  readonly metadata: GeneratedArtifactMetadataStore
  readonly storage: ImmutableArtifactStorage
  readonly now: () => Date
}

export interface DownloadGeneratedArtifactRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
  readonly artifactId: string
}

export interface GeneratedArtifactDownload {
  readonly artifact: GeneratedArtifactMetadata
  readonly content: Uint8Array
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const digestPattern = /^[0-9a-f]{64}$/

function digest(content: Uint8Array): string {
  return createHash('sha256').update(content).digest('hex')
}

function storageKeyForArtifact(id: string): string {
  return createHash('sha256')
    .update(`devrunbook:generated-artifact:${id}`, 'utf8')
    .digest('hex')
}

function assertCreateRequest(request: CreateGeneratedArtifactRequest): void {
  if (
    !uuidPattern.test(request.artifactId) ||
    !uuidPattern.test(request.runId)
  ) {
    throw new DomainError(
      'generated_artifact_identifier_invalid',
      'Artifact and run identifiers must be UUIDs',
    )
  }
  if (!generatedArtifactTypes.includes(request.artifactType)) {
    throw new DomainError(
      'generated_artifact_type_invalid',
      'Generated artifact type is not supported',
    )
  }
  if (
    request.filename.length === 0 ||
    request.filename.length > 255 ||
    request.filename === '.' ||
    request.filename === '..' ||
    /[\\/\0\r\n]/u.test(request.filename)
  ) {
    throw new DomainError(
      'generated_artifact_filename_invalid',
      'Artifact filename must be a safe basename',
    )
  }
  if (
    request.mediaType.length === 0 ||
    request.mediaType.length > 255 ||
    /[\0\r\n]/u.test(request.mediaType)
  ) {
    throw new DomainError(
      'generated_artifact_media_type_invalid',
      'Artifact media type is invalid',
    )
  }
}

function assertStoredArtifactMatches(
  candidate: GeneratedArtifactMetadata,
  stored: GeneratedArtifactMetadata,
): void {
  if (
    stored.id !== candidate.id ||
    stored.workspaceId !== candidate.workspaceId ||
    stored.runId !== candidate.runId ||
    stored.artifactType !== candidate.artifactType ||
    stored.storageKey !== candidate.storageKey ||
    stored.filename !== candidate.filename ||
    stored.mediaType !== candidate.mediaType ||
    stored.sizeBytes !== candidate.sizeBytes ||
    stored.sha256 !== candidate.sha256
  ) {
    throw new DomainError(
      'generated_artifact_store_invariant_failed',
      'Artifact store returned metadata that does not match the immutable request',
    )
  }
}

export async function createGeneratedArtifact(
  dependencies: GeneratedArtifactDependencies,
  request: CreateGeneratedArtifactRequest,
): Promise<StoreGeneratedArtifactResult> {
  assertCreateRequest(request)
  await authorizeWorkspaceAction(dependencies.authorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action: 'write',
  })

  const content = new Uint8Array(request.content)
  const sha256 = digest(content)
  const candidate: GeneratedArtifactMetadata = Object.freeze({
    id: request.artifactId,
    workspaceId: request.workspaceId,
    runId: request.runId,
    artifactType: request.artifactType,
    storageKey: storageKeyForArtifact(request.artifactId),
    filename: request.filename,
    mediaType: request.mediaType,
    sizeBytes: BigInt(content.byteLength),
    sha256,
    expiresAt: request.expiresAt?.toISOString() ?? null,
    createdAt: dependencies.now().toISOString(),
  })

  await dependencies.storage.putImmutable(candidate.storageKey, content, sha256)
  const result = await dependencies.metadata.createIdempotently(candidate)
  assertStoredArtifactMatches(candidate, result.artifact)
  return Object.freeze({
    artifact: Object.freeze({ ...result.artifact }),
    created: result.created,
  })
}

export async function downloadGeneratedArtifact(
  dependencies: Pick<
    GeneratedArtifactDependencies,
    'authorization' | 'metadata' | 'storage'
  > & { readonly now?: () => Date },
  request: DownloadGeneratedArtifactRequest,
): Promise<GeneratedArtifactDownload> {
  await authorizeWorkspaceAction(dependencies.authorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action: 'read',
  })
  const artifact = await dependencies.metadata.findByIdInWorkspace(
    request.artifactId,
    request.workspaceId,
  )
  if (!artifact) {
    throw new DomainError(
      'generated_artifact_not_found',
      'Generated artifact was not found',
    )
  }
  if (artifact.expiresAt !== null) {
    const expiry = new Date(artifact.expiresAt).getTime()
    if (!Number.isFinite(expiry)) {
      throw new DomainError(
        'generated_artifact_integrity_failed',
        'Generated artifact expiry metadata is invalid',
      )
    }
    if (expiry <= (dependencies.now?.() ?? new Date()).getTime()) {
      throw new DomainError(
        'generated_artifact_expired',
        'Generated artifact has expired',
      )
    }
  }
  if (!digestPattern.test(artifact.sha256)) {
    throw new DomainError(
      'generated_artifact_integrity_failed',
      'Generated artifact metadata has an invalid digest',
    )
  }
  const content = await dependencies.storage.read(artifact.storageKey)
  const computed = digest(content)
  if (
    computed !== artifact.sha256 ||
    BigInt(content.byteLength) !== artifact.sizeBytes
  ) {
    throw new DomainError(
      'generated_artifact_integrity_failed',
      'Generated artifact bytes do not match immutable metadata',
    )
  }
  return Object.freeze({
    artifact: Object.freeze({ ...artifact }),
    content: new Uint8Array(content),
  })
}
