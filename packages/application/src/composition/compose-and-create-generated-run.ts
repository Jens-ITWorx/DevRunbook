import {
  composeCanonicalPrompt,
  type CanonicalPromptRequest,
} from '@devrunbook/composer'

import {
  computeRenderDigest,
  createGeneratedRun,
  type GeneratedRunCreationDependencies,
  type GeneratedRunLintResult,
  type GeneratedRunSnapshots,
  type StoreGeneratedRunResult,
} from '../generated-runs/create-generated-run'
import {
  authorizeWorkspaceAction,
  type WorkspaceAuthorizationLookup,
} from '../auth/workspace-authorization'
import { validateCompositionRequest } from './validate-composition-request'

export interface ComposeAndCreateGeneratedRunRequest {
  /** Must already have conditions and policy precedence resolved upstream. */
  readonly prompt: CanonicalPromptRequest
  readonly snapshots: GeneratedRunSnapshots
  readonly lint: GeneratedRunLintResult
  readonly generatedBy: string
  readonly workspaceId: string
  readonly playbookVersionId: string
  readonly sourceDraftId?: string | null
  readonly idempotencyKey: string
}

export interface ComposeAndCreateGeneratedRunDependencies extends GeneratedRunCreationDependencies {
  readonly workspaceAuthorization: WorkspaceAuthorizationLookup
}

/**
 * The application boundary joining deterministic composition to immutable
 * persistence. No condition evaluation, lint rewriting, or prompt mutation is
 * allowed between rendering and digesting.
 */
export async function composeAndCreateGeneratedRun(
  dependencies: ComposeAndCreateGeneratedRunDependencies,
  request: ComposeAndCreateGeneratedRunRequest,
): Promise<StoreGeneratedRunResult> {
  await authorizeWorkspaceAction(dependencies.workspaceAuthorization, {
    actor: { userId: request.generatedBy },
    workspaceId: request.workspaceId,
    action: 'write',
  })
  validateCompositionRequest(request.prompt, request.snapshots)
  const renderedPrompt = composeCanonicalPrompt(request.prompt)
  const renderDigest = computeRenderDigest(renderedPrompt)

  // createGeneratedRun independently recomputes and verifies this digest before
  // invoking the store, preserving defense in depth at the persistence boundary.
  return createGeneratedRun(dependencies, {
    workspaceId: request.workspaceId,
    generatedBy: request.generatedBy,
    ...(request.sourceDraftId === undefined
      ? {}
      : { sourceDraftId: request.sourceDraftId }),
    playbookVersionId: request.playbookVersionId,
    snapshots: request.snapshots,
    lint: request.lint,
    renderedPrompt,
    renderDigest,
    idempotencyKey: request.idempotencyKey,
  })
}
