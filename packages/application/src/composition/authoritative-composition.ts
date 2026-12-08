import {
  composePreview,
  type ComposePreviewRequest,
  type ComposePreviewResult,
  type PlaybookMetadata,
  type PlaybookSpecification,
} from '@devrunbook/composer'
import { DomainError, type AutonomyLevel } from '@devrunbook/domain'
import type { RepositoryProfile } from '@devrunbook/repository-intel'

import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
  type WorkspaceAuthorizationLookup,
} from '../auth/workspace-authorization'
import {
  createGeneratedRun,
  type GeneratedRunCreationDependencies,
  type GeneratedRunLintResult,
  type GeneratedRunSnapshots,
  type ImmutableJsonObject,
  type ImmutableJsonValue,
  type StoreGeneratedRunResult,
} from '../generated-runs/create-generated-run'

export interface CompositionPlaybookVersion {
  readonly id: string
  readonly slug: string
  readonly version: string
  readonly digest: string
  readonly lifecycle: string
  readonly manifest: Readonly<Record<string, unknown>>
  readonly template: string
}

export interface CompositionRepositoryProfileRevision {
  readonly id: string
  readonly repositoryId: string
  readonly revisionNumber: number
  readonly contentDigest: string
  readonly profile: RepositoryProfile
}

export interface CompositionSourceReader {
  findPublishedPlaybookVersion(
    workspaceId: string,
    slug: string,
    version: string,
  ): Promise<CompositionPlaybookVersion | null>
  findPublishedPlaybookVersionById(
    workspaceId: string,
    versionId: string,
  ): Promise<CompositionPlaybookVersion | null>
  findRepositoryProfileRevision(
    workspaceId: string,
    revisionId: string,
  ): Promise<CompositionRepositoryProfileRevision | null>
}

export interface AuthoritativeCompositionDependencies {
  readonly authorization: WorkspaceAuthorizationLookup
  readonly sources: CompositionSourceReader
}

export interface AuthoritativeCompositionRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
  readonly playbook: {
    readonly slug: string
    readonly version: string
  }
  readonly repositoryProfileRevisionId?: string | null
  readonly inputs: Readonly<Record<string, unknown>>
  readonly scopeOverrides?: ComposePreviewRequest['scopeOverrides']
  readonly workMode: string
  readonly autonomyLevel: AutonomyLevel
  readonly outputFormat?: 'prompt' | 'markdown' | 'run-pack'
  readonly confirmedUnsafeCommandIds?: readonly string[]
}

export interface AuthoritativeCompositionResult {
  readonly playbookVersionId: string
  readonly repositoryProfileRevisionId: string | null
  readonly preview: ComposePreviewResult
  readonly snapshots: GeneratedRunSnapshots
}

export interface GenerateAuthoritativeCompositionRequest extends AuthoritativeCompositionRequest {
  readonly sourceDraftId?: string | null
  readonly idempotencyKey: string
}

function plainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function immutableJson(value: unknown, path: string): ImmutableJsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value))
    return value.map((item, index) => immutableJson(item, `${path}[${index}]`))
  if (plainObject(value))
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right, 'en'))
        .map(([key, item]) => [key, immutableJson(item, `${path}.${key}`)]),
    )
  throw new DomainError(
    'composition_source_invalid',
    'An immutable composition source contains invalid JSON data',
    { path },
  )
}

function immutableJsonObject(
  value: unknown,
  path: string,
): ImmutableJsonObject {
  const normalized = immutableJson(value, path)
  if (
    normalized === null ||
    Array.isArray(normalized) ||
    typeof normalized !== 'object'
  )
    throw new DomainError(
      'composition_source_invalid',
      'An immutable composition source must contain a JSON object',
      { path },
    )
  return normalized as ImmutableJsonObject
}

function manifestContract(version: CompositionPlaybookVersion): {
  readonly metadata: PlaybookMetadata
  readonly specification: PlaybookSpecification
} {
  const metadata = version.manifest.metadata
  const specification = version.manifest.spec
  if (
    !plainObject(metadata) ||
    typeof metadata.slug !== 'string' ||
    typeof metadata.version !== 'string' ||
    typeof metadata.title !== 'string' ||
    metadata.slug !== version.slug ||
    metadata.version !== version.version ||
    !plainObject(specification) ||
    !plainObject(specification.intent) ||
    typeof specification.intent.outcome !== 'string'
  ) {
    throw new DomainError(
      'composition_playbook_integrity_failed',
      'Published playbook metadata does not match its immutable version',
    )
  }
  return {
    metadata: {
      slug: metadata.slug,
      version: metadata.version,
      title: metadata.title,
    },
    specification: specification as unknown as PlaybookSpecification,
  }
}

async function resolveComposition(
  dependencies: AuthoritativeCompositionDependencies,
  request: AuthoritativeCompositionRequest,
): Promise<AuthoritativeCompositionResult> {
  await authorizeWorkspaceAction(dependencies.authorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action: 'write',
  })
  const version = await dependencies.sources.findPublishedPlaybookVersion(
    request.workspaceId,
    request.playbook.slug,
    request.playbook.version,
  )
  if (!version)
    throw new DomainError(
      'composition_source_not_found',
      'Composition source not found',
    )
  if (
    version.slug !== request.playbook.slug ||
    version.version !== request.playbook.version ||
    !/^[0-9a-f]{64}$/u.test(version.digest)
  )
    throw new DomainError(
      'composition_playbook_integrity_failed',
      'Published playbook metadata does not match its immutable version',
    )

  const revision = request.repositoryProfileRevisionId
    ? await dependencies.sources.findRepositoryProfileRevision(
        request.workspaceId,
        request.repositoryProfileRevisionId,
      )
    : null
  if (request.repositoryProfileRevisionId && !revision)
    throw new DomainError(
      'composition_source_not_found',
      'Composition source not found',
    )
  if (
    revision &&
    (revision.id !== request.repositoryProfileRevisionId ||
      revision.revisionNumber !== revision.profile.metadata.revision ||
      revision.contentDigest !== revision.profile.metadata.contentDigest ||
      !/^[0-9a-f]{64}$/u.test(revision.contentDigest))
  )
    throw new DomainError(
      'composition_repository_integrity_failed',
      'Repository profile metadata does not match its immutable revision',
    )

  const contract = manifestContract(version)
  const preview = composePreview({
    metadata: contract.metadata,
    specification: contract.specification,
    template: version.template,
    inputs: request.inputs,
    workMode: request.workMode,
    autonomyLevel: request.autonomyLevel,
    repositoryProfile: revision?.profile ?? null,
    ...(request.scopeOverrides
      ? { scopeOverrides: request.scopeOverrides }
      : {}),
    ...(request.confirmedUnsafeCommandIds
      ? { confirmedUnsafeCommandIds: request.confirmedUnsafeCommandIds }
      : {}),
  })
  const snapshots: GeneratedRunSnapshots = {
    playbook: immutableJsonObject(
      {
        id: version.id,
        slug: version.slug,
        version: version.version,
        digest: version.digest,
        lifecycle: version.lifecycle,
        manifest: version.manifest,
        template: version.template,
      },
      'playbook',
    ),
    repositoryProfile: revision
      ? immutableJsonObject(
          {
            revisionId: revision.id,
            repositoryId: revision.repositoryId,
            revisionNumber: revision.revisionNumber,
            contentDigest: revision.contentDigest,
            profile: revision.profile,
          },
          'repositoryProfile',
        )
      : null,
    normalizedInput: immutableJsonObject(
      preview.normalizedInput,
      'normalizedInput',
    ),
    policy: immutableJsonObject(
      {
        workMode: request.workMode,
        autonomyLevel: request.autonomyLevel,
        outputFormat: request.outputFormat ?? 'prompt',
        compatibility: preview.compatibility,
        resolvedPolicies: preview.resolvedPolicies,
        resolvedScope: preview.resolvedScope,
      },
      'policy',
    ),
    provenance: immutableJson(
      [
        ...preview.provenance.map((item) => ({
          kind: 'block',
          ...item,
        })),
        ...preview.conditionAccesses.map((item) => ({
          kind: 'condition-fact',
          ...item,
        })),
      ],
      'provenance',
    ) as readonly ImmutableJsonValue[],
  }
  return {
    playbookVersionId: version.id,
    repositoryProfileRevisionId: revision?.id ?? null,
    preview,
    snapshots,
  }
}

export function previewAuthoritativeComposition(
  dependencies: AuthoritativeCompositionDependencies,
  request: AuthoritativeCompositionRequest,
): Promise<AuthoritativeCompositionResult> {
  return resolveComposition(dependencies, request)
}

export async function generateAuthoritativeComposition(
  dependencies: AuthoritativeCompositionDependencies &
    GeneratedRunCreationDependencies,
  request: GenerateAuthoritativeCompositionRequest,
): Promise<StoreGeneratedRunResult> {
  const resolved = await resolveComposition(dependencies, request)
  const lint: GeneratedRunLintResult = {
    exportReadiness: resolved.preview.exportReadiness,
    findings: resolved.preview.lintFindings,
  }
  return createGeneratedRun(dependencies, {
    workspaceId: request.workspaceId,
    generatedBy: request.actor!.userId,
    sourceDraftId: request.sourceDraftId ?? null,
    playbookVersionId: resolved.playbookVersionId,
    snapshots: resolved.snapshots,
    lint,
    renderedPrompt: resolved.preview.renderedPrompt,
    renderDigest: resolved.preview.renderDigest,
    idempotencyKey: request.idempotencyKey,
  })
}
