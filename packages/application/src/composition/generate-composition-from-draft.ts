import type { ScopeOverrides } from '@devrunbook/composer'
import { DomainError } from '@devrunbook/domain'

import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
} from '../auth/workspace-authorization'
import {
  createGeneratedRun,
  type GeneratedRunCreationDependencies,
  type GeneratedRunLintResult,
  type StoreGeneratedRunResult,
} from '../generated-runs/create-generated-run'
import {
  previewAuthoritativeComposition,
  type AuthoritativeCompositionDependencies,
} from './authoritative-composition'
import type {
  CompositionDraftStore,
  CompositionJsonObject,
} from './composition-drafts'

export interface GenerateCompositionFromDraftDependencies
  extends
    AuthoritativeCompositionDependencies,
    GeneratedRunCreationDependencies {
  readonly drafts: CompositionDraftStore
}

export interface GenerateCompositionFromDraftRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
  readonly draftId: string
  readonly idempotencyKey: string
}

function stringArray(
  value: unknown,
  path: string,
): readonly string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string'))
    throw new DomainError(
      'composition_draft_invalid',
      'Composition draft is invalid',
      { issues: [`${path} must contain only strings`] },
    )
  return value
}

function scopeOverrides(value: CompositionJsonObject): ScopeOverrides {
  const supported = new Set([
    'includedPaths',
    'excludedPaths',
    'allowableChangeTypes',
    'repositoryWideRead',
  ])
  const unknown = Object.keys(value).filter((key) => !supported.has(key))
  if (
    unknown.length > 0 ||
    (value.repositoryWideRead !== undefined &&
      typeof value.repositoryWideRead !== 'boolean')
  )
    throw new DomainError(
      'composition_draft_invalid',
      'Composition draft is invalid',
      { issues: ['scopeOverrides contains unsupported values'] },
    )
  const includedPaths = stringArray(
    value.includedPaths,
    'scopeOverrides.includedPaths',
  )
  const excludedPaths = stringArray(
    value.excludedPaths,
    'scopeOverrides.excludedPaths',
  )
  const allowableChangeTypes = stringArray(
    value.allowableChangeTypes,
    'scopeOverrides.allowableChangeTypes',
  )
  return {
    ...(includedPaths ? { includedPaths } : {}),
    ...(excludedPaths ? { excludedPaths } : {}),
    ...(allowableChangeTypes ? { allowableChangeTypes } : {}),
    ...(typeof value.repositoryWideRead === 'boolean'
      ? { repositoryWideRead: value.repositoryWideRead }
      : {}),
  }
}

function assertNoPolicyOverride(value: CompositionJsonObject): void {
  if (Object.keys(value).length > 0)
    throw new DomainError(
      'composition_draft_invalid',
      'Composition draft is invalid',
      { issues: ['policyOverrides are not available in the MVP'] },
    )
}

export async function generateCompositionFromDraft(
  dependencies: GenerateCompositionFromDraftDependencies,
  request: GenerateCompositionFromDraftRequest,
): Promise<StoreGeneratedRunResult> {
  const actor = await authorizeWorkspaceAction(dependencies.authorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action: 'write',
  })
  const draft = await dependencies.drafts.findByIdForWorkspace(
    request.workspaceId,
    request.draftId,
  )
  if (!draft)
    throw new DomainError(
      'composition_draft_not_found',
      'Composition draft not found',
    )
  assertNoPolicyOverride(draft.policyOverrides)
  const version = await dependencies.sources.findPublishedPlaybookVersionById(
    request.workspaceId,
    draft.playbookVersionId,
  )
  if (!version)
    throw new DomainError(
      'composition_source_not_found',
      'Composition source not found',
    )

  const resolved = await previewAuthoritativeComposition(dependencies, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    playbook: { slug: version.slug, version: version.version },
    repositoryProfileRevisionId: draft.repositoryProfileRevisionId,
    inputs: draft.inputs,
    scopeOverrides: scopeOverrides(draft.scopeOverrides),
    workMode: draft.workMode,
    autonomyLevel: draft.autonomyLevel,
    outputFormat: draft.outputFormat,
  })
  if (
    resolved.playbookVersionId !== draft.playbookVersionId ||
    resolved.repositoryProfileRevisionId !== draft.repositoryProfileRevisionId
  )
    throw new DomainError(
      'composition_source_changed',
      'Composition sources changed while the immutable task was generated',
    )

  const lint: GeneratedRunLintResult = {
    exportReadiness: resolved.preview.exportReadiness,
    findings: resolved.preview.lintFindings,
  }
  return createGeneratedRun(dependencies, {
    workspaceId: request.workspaceId,
    generatedBy: actor.userId,
    sourceDraftId: draft.id,
    playbookVersionId: resolved.playbookVersionId,
    snapshots: resolved.snapshots,
    lint,
    renderedPrompt: resolved.preview.renderedPrompt,
    renderDigest: resolved.preview.renderDigest,
    idempotencyKey: request.idempotencyKey,
  })
}
