import {
  applyRepositoryProfileServerMetadata,
  exportRepositoryProfileJson,
  exportRepositoryProfileYaml,
  type RepositoryProfile,
  type RepositoryProfileValidationIssue,
  validateRepositoryProfile,
} from '@devrunbook/repository-intel'
import { DomainError } from '@devrunbook/domain'

import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
  type WorkspaceAuthorizationLookup,
} from '../auth/workspace-authorization'

export type RepositoryIdentitySource = 'manual' | 'gitea'

export interface RepositorySummary {
  readonly id: string
  readonly displayName: string
  readonly sourceType: RepositoryIdentitySource
  readonly defaultBranch: string | null
  readonly archived: boolean
  readonly currentProfileRevision: number | null
  readonly lastSnapshotAt: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

export interface RepositoryProfileDraft {
  readonly apiVersion: RepositoryProfile['apiVersion']
  readonly kind: RepositoryProfile['kind']
  readonly metadata: Omit<
    RepositoryProfile['metadata'],
    'revision' | 'contentDigest'
  >
  readonly spec: RepositoryProfile['spec']
}

export interface RepositoryProfileRevision {
  readonly id: string
  readonly repositoryId: string
  readonly revisionNumber: number
  readonly profile: RepositoryProfile
  readonly contentDigest: string
  readonly createdBy: string
  readonly createdAt: string
}

export interface RepositoryPage {
  readonly items: readonly RepositorySummary[]
  readonly nextCursor: string | null
}

export interface RepositoryListQuery {
  readonly q?: string
  readonly cursor?: string | null
  readonly source?: RepositoryIdentitySource
  readonly archived?: boolean
  readonly limit?: number
}

export interface StrongProfileEtag {
  readonly revision: number
  readonly contentDigest: string
}

export interface CreateManualRepositoryStoreRequest {
  readonly workspaceId: string
  readonly createdBy: string
  readonly displayName: string
  readonly defaultBranch: string | null
  readonly initialProfile: RepositoryProfile
}

export interface AppendRepositoryProfileRevisionStoreRequest {
  readonly workspaceId: string
  readonly repositoryId: string
  readonly createdBy: string
  readonly expected: StrongProfileEtag
  /**
   * Structurally and semantically validated effective values. The application
   * deliberately removes client revision/digest fields. The store must lock the
   * current row, enforce expected, allocate the next revision, apply a new
   * digest, and return the current row with created=false for a semantic no-op.
   */
  readonly validatedDraft: RepositoryProfileDraft
}

export interface AppendRepositoryProfileRevisionStoreResult {
  readonly revision: RepositoryProfileRevision
  readonly created: boolean
}

export interface RepositoryStore {
  listForWorkspace(
    workspaceId: string,
    query: RepositoryListQuery,
  ): Promise<RepositoryPage>
  findByIdForWorkspace(
    workspaceId: string,
    repositoryId: string,
  ): Promise<RepositorySummary | null>
  findCurrentProfileForWorkspace(
    workspaceId: string,
    repositoryId: string,
  ): Promise<RepositoryProfileRevision | null>
  /** Atomically creates the manual identity and immutable revision 1. */
  createManualWithInitialProfile(
    request: CreateManualRepositoryStoreRequest,
  ): Promise<{
    readonly repository: RepositorySummary
    readonly revision: RepositoryProfileRevision
  }>
  /**
   * Performs expected-ETag comparison and revision allocation under a row lock.
   * Cross-workspace or missing identities return null without revealing which.
   */
  appendImmutableRevision(
    request: AppendRepositoryProfileRevisionStoreRequest,
  ): Promise<AppendRepositoryProfileRevisionStoreResult | null>
}

export interface RepositoryUseCaseDependencies {
  readonly authorization: WorkspaceAuthorizationLookup
  readonly store: RepositoryStore
  readonly now: () => Date
}

export interface RepositoryActorRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
}

export interface GetRepositoryRequest extends RepositoryActorRequest {
  readonly repositoryId: string
}

export interface CreateManualRepositoryRequest extends RepositoryActorRequest {
  readonly displayName: string
  readonly profileDraft: unknown
}

export interface AppendRepositoryProfileRevisionRequest extends GetRepositoryRequest {
  readonly expectedEtag: string
  readonly profileDraft: unknown
}

export interface ExportCurrentRepositoryProfileRequest extends GetRepositoryRequest {
  readonly format: 'json' | 'yaml'
}

export interface RepositoryProfileRevisionResult {
  readonly revision: RepositoryProfileRevision
  readonly etag: string
}

export interface AppendRepositoryProfileRevisionResult extends RepositoryProfileRevisionResult {
  readonly created: boolean
}

function repositoryNotFound(): never {
  throw new DomainError('repository_not_found', 'Repository not found')
}

function invalidProfile(
  issues: readonly RepositoryProfileValidationIssue[],
): never {
  throw new DomainError(
    'repository_profile_invalid',
    'Repository profile is invalid',
    { issues },
  )
}

function validatedProfile(value: unknown): RepositoryProfile {
  const result = validateRepositoryProfile(value, { verifyDigest: false })
  if (!result.valid) invalidProfile(result.issues)
  return result.profile
}

function withoutServerMetadata(
  profile: RepositoryProfile,
): RepositoryProfileDraft {
  const metadata: RepositoryProfileDraft['metadata'] = {
    name: profile.metadata.name,
    source: profile.metadata.source,
    ...(profile.metadata.capturedAt !== undefined
      ? { capturedAt: profile.metadata.capturedAt }
      : {}),
    ...(profile.metadata.sourceReference !== undefined
      ? { sourceReference: profile.metadata.sourceReference }
      : {}),
  }
  return {
    apiVersion: profile.apiVersion,
    kind: profile.kind,
    metadata,
    spec: profile.spec,
  }
}

function assertDisplayName(value: string): string {
  const displayName = value.trim()
  if (displayName.length === 0 || displayName.length > 120) {
    throw new DomainError(
      'repository_input_invalid',
      'Repository input is invalid',
      {
        issues: [
          {
            path: '/displayName',
            code: 'display_name_invalid',
            message: 'Display name must contain between 1 and 120 characters',
            remediation: 'Provide the operator-visible repository name.',
          },
        ],
      },
    )
  }
  return displayName
}

export function formatStrongProfileEtag(
  revision: number,
  contentDigest: string,
): string {
  if (!Number.isInteger(revision) || revision < 1) {
    throw new RangeError('Profile ETag revision must be a positive integer')
  }
  if (!/^[a-f0-9]{64}$/u.test(contentDigest)) {
    throw new TypeError('Profile ETag digest must be lowercase SHA-256')
  }
  return `"profile:${revision}:${contentDigest}"`
}

export function parseStrongProfileEtag(value: string): StrongProfileEtag {
  const match = /^"profile:([1-9]\d*):([a-f0-9]{64})"$/u.exec(value)
  if (!match) {
    throw new DomainError(
      'repository_profile_etag_invalid',
      'A valid current profile ETag is required',
    )
  }
  const revision = Number(match[1])
  if (!Number.isSafeInteger(revision)) {
    throw new DomainError(
      'repository_profile_etag_invalid',
      'A valid current profile ETag is required',
    )
  }
  return { revision, contentDigest: match[2]! }
}

async function authorize(
  dependencies: RepositoryUseCaseDependencies,
  request: RepositoryActorRequest,
  action: 'read' | 'write',
): Promise<string> {
  const context = await authorizeWorkspaceAction(dependencies.authorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action,
  })
  return context.userId
}

export async function listRepositories(
  dependencies: RepositoryUseCaseDependencies,
  request: RepositoryActorRequest & { readonly query?: RepositoryListQuery },
): Promise<RepositoryPage> {
  await authorize(dependencies, request, 'read')
  return dependencies.store.listForWorkspace(
    request.workspaceId,
    request.query ?? {},
  )
}

export async function getRepository(
  dependencies: RepositoryUseCaseDependencies,
  request: GetRepositoryRequest,
): Promise<RepositorySummary> {
  await authorize(dependencies, request, 'read')
  return (
    (await dependencies.store.findByIdForWorkspace(
      request.workspaceId,
      request.repositoryId,
    )) ?? repositoryNotFound()
  )
}

export async function createManualRepository(
  dependencies: RepositoryUseCaseDependencies,
  request: CreateManualRepositoryRequest,
): Promise<{
  readonly repository: RepositorySummary
  readonly revision: RepositoryProfileRevision
  readonly etag: string
}> {
  const createdBy = await authorize(dependencies, request, 'write')
  const displayName = assertDisplayName(request.displayName)
  const supplied = validatedProfile(request.profileDraft)
  const suppliedMetadata = withoutServerMetadata(supplied).metadata
  const source = suppliedMetadata.source === 'imported' ? 'imported' : 'manual'
  const capturedAt =
    source === 'imported' && suppliedMetadata.capturedAt
      ? suppliedMetadata.capturedAt
      : dependencies.now().toISOString()
  const manualProfile: RepositoryProfile = {
    ...supplied,
    metadata: {
      ...suppliedMetadata,
      name: displayName,
      source,
      capturedAt,
      revision: 1,
    },
  }
  const initialProfile = applyRepositoryProfileServerMetadata(manualProfile, 1)
  const result = await dependencies.store.createManualWithInitialProfile({
    workspaceId: request.workspaceId,
    createdBy,
    displayName,
    defaultBranch: initialProfile.spec.defaultBranch ?? null,
    initialProfile,
  })
  return {
    ...result,
    etag: formatStrongProfileEtag(
      result.revision.revisionNumber,
      result.revision.contentDigest,
    ),
  }
}

export async function getCurrentRepositoryProfile(
  dependencies: RepositoryUseCaseDependencies,
  request: GetRepositoryRequest,
): Promise<RepositoryProfileRevisionResult> {
  await authorize(dependencies, request, 'read')
  const revision = await dependencies.store.findCurrentProfileForWorkspace(
    request.workspaceId,
    request.repositoryId,
  )
  if (!revision) repositoryNotFound()
  return {
    revision,
    etag: formatStrongProfileEtag(
      revision.revisionNumber,
      revision.contentDigest,
    ),
  }
}

export async function appendRepositoryProfileRevision(
  dependencies: RepositoryUseCaseDependencies,
  request: AppendRepositoryProfileRevisionRequest,
): Promise<AppendRepositoryProfileRevisionResult> {
  const createdBy = await authorize(dependencies, request, 'write')
  const expected = parseStrongProfileEtag(request.expectedEtag)
  const profile = validatedProfile(request.profileDraft)
  const result = await dependencies.store.appendImmutableRevision({
    workspaceId: request.workspaceId,
    repositoryId: request.repositoryId,
    createdBy,
    expected,
    validatedDraft: withoutServerMetadata(profile),
  })
  if (!result) repositoryNotFound()
  return {
    ...result,
    etag: formatStrongProfileEtag(
      result.revision.revisionNumber,
      result.revision.contentDigest,
    ),
  }
}

export async function exportCurrentRepositoryProfile(
  dependencies: RepositoryUseCaseDependencies,
  request: ExportCurrentRepositoryProfileRequest,
): Promise<{
  readonly contentType: 'application/json' | 'application/yaml'
  readonly body: string
  readonly etag: string
}> {
  const current = await getCurrentRepositoryProfile(dependencies, request)
  return {
    contentType:
      request.format === 'json' ? 'application/json' : 'application/yaml',
    body:
      request.format === 'json'
        ? exportRepositoryProfileJson(current.revision.profile)
        : exportRepositoryProfileYaml(current.revision.profile),
    etag: current.etag,
  }
}
