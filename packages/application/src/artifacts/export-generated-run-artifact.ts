import { createHash } from 'node:crypto'

import { DomainError } from '@devrunbook/domain'

import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
} from '../auth/workspace-authorization'
import type { GeneratedRun } from '../generated-runs/create-generated-run'
import type { GeneratedRunReader } from '../generated-runs/get-generated-run'
import {
  createGeneratedArtifact,
  type GeneratedArtifactDependencies,
  type StoreGeneratedArtifactResult,
} from './generated-artifact'

export const synchronousRunArtifactTypes = [
  'prompt_text',
  'markdown',
  'run_pack_zip',
  'agents_suggestion',
] as const

export type SynchronousRunArtifactType =
  (typeof synchronousRunArtifactTypes)[number]

export interface RenderedRunArtifact {
  readonly content: Uint8Array
  readonly filename: string
  readonly mediaType: string
}

export interface RunArtifactRenderer {
  render(run: GeneratedRun): Promise<RenderedRunArtifact>
}

export interface ExportGeneratedRunArtifactDependencies extends GeneratedArtifactDependencies {
  readonly runs: GeneratedRunReader
  readonly maxArtifactBytes: number
  readonly retentionDays: number
  readonly markdownRenderer: RunArtifactRenderer
  /** Injected by the Run Pack core; absence is an explicit degraded state. */
  readonly runPackRenderer?: RunArtifactRenderer
  readonly agentsSuggestionRenderer?: RunArtifactRenderer
}

export interface ExportGeneratedRunArtifactRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
  readonly runId: string
  readonly artifactType: SynchronousRunArtifactType
  readonly idempotencyKey: string
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu

function deterministicArtifactId(
  workspaceId: string,
  runId: string,
  artifactType: SynchronousRunArtifactType,
  idempotencyKey: string,
): string {
  const bytes = createHash('sha256')
    .update('devrunbook:artifact-idempotency:v1\0', 'utf8')
    .update(workspaceId, 'utf8')
    .update('\0', 'utf8')
    .update(runId, 'utf8')
    .update('\0', 'utf8')
    .update(artifactType, 'utf8')
    .update('\0', 'utf8')
    .update(idempotencyKey, 'utf8')
    .digest()
    .subarray(0, 16)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function safeSlug(run: GeneratedRun): string {
  const raw = run.snapshots.playbook.slug
  const normalized =
    typeof raw === 'string'
      ? raw
          .normalize('NFKD')
          .toLowerCase()
          .replace(/[^a-z0-9]+/gu, '-')
          .replace(/^-+|-+$/gu, '')
          .slice(0, 100)
      : ''
  return normalized || `generated-task-${run.id.slice(0, 8)}`
}

function textArtifact(
  run: GeneratedRun,
  markdown: boolean,
): RenderedRunArtifact {
  const extension = markdown ? 'md' : 'txt'
  return {
    content: new TextEncoder().encode(run.renderedPrompt),
    filename: `${safeSlug(run)}-${run.id.slice(0, 8)}.${extension}`,
    mediaType: markdown
      ? 'text/markdown; charset=utf-8'
      : 'text/plain; charset=utf-8',
  }
}

async function renderArtifact(
  dependencies: ExportGeneratedRunArtifactDependencies,
  run: GeneratedRun,
  artifactType: SynchronousRunArtifactType,
): Promise<RenderedRunArtifact> {
  if (artifactType === 'prompt_text') return textArtifact(run, false)
  if (artifactType === 'markdown') {
    return dependencies.markdownRenderer.render(run)
  }
  const renderer =
    artifactType === 'run_pack_zip'
      ? dependencies.runPackRenderer
      : dependencies.agentsSuggestionRenderer
  if (!renderer) {
    throw new DomainError(
      'generated_artifact_renderer_unavailable',
      'Requested artifact generation is temporarily unavailable',
    )
  }
  return renderer.render(run)
}

function expiresAt(now: Date, retentionDays: number): Date {
  return new Date(now.getTime() + retentionDays * 86_400_000)
}

export async function exportGeneratedRunArtifact(
  dependencies: ExportGeneratedRunArtifactDependencies,
  request: ExportGeneratedRunArtifactRequest,
): Promise<StoreGeneratedArtifactResult> {
  if (!uuidPattern.test(request.runId)) {
    throw new DomainError(
      'generated_artifact_run_not_found',
      'Generated run was not found',
    )
  }
  if (
    request.idempotencyKey.length === 0 ||
    request.idempotencyKey.length > 255 ||
    request.idempotencyKey.trim() !== request.idempotencyKey ||
    /[\0\r\n]/u.test(request.idempotencyKey)
  ) {
    throw new DomainError(
      'generated_artifact_idempotency_key_invalid',
      'Idempotency key must contain 1 to 255 safe characters',
    )
  }
  if (!synchronousRunArtifactTypes.includes(request.artifactType)) {
    throw new DomainError(
      'generated_artifact_type_invalid',
      'Generated artifact type is not supported by this endpoint',
    )
  }
  if (
    !Number.isSafeInteger(dependencies.maxArtifactBytes) ||
    dependencies.maxArtifactBytes < 1 ||
    !Number.isSafeInteger(dependencies.retentionDays) ||
    dependencies.retentionDays < 1
  ) {
    throw new DomainError(
      'generated_artifact_configuration_invalid',
      'Generated artifact limits are invalid',
    )
  }

  await authorizeWorkspaceAction(dependencies.authorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action: 'write',
  })

  const run = await dependencies.runs.findByIdForWorkspace(
    request.workspaceId,
    request.runId,
  )
  if (!run) {
    throw new DomainError(
      'generated_artifact_run_not_found',
      'Generated run was not found',
    )
  }
  const rendered = await renderArtifact(dependencies, run, request.artifactType)
  const expectedMediaType: Record<SynchronousRunArtifactType, string> = {
    prompt_text: 'text/plain; charset=utf-8',
    markdown: 'text/markdown; charset=utf-8',
    run_pack_zip: 'application/zip',
    agents_suggestion: 'text/markdown; charset=utf-8',
  }
  const expectedSuffix: Record<SynchronousRunArtifactType, string> = {
    prompt_text: '.txt',
    markdown: '.md',
    run_pack_zip: '.zip',
    agents_suggestion: '.suggested',
  }
  if (
    rendered.mediaType !== expectedMediaType[request.artifactType] ||
    !rendered.filename
      .toLowerCase()
      .endsWith(expectedSuffix[request.artifactType])
  ) {
    throw new DomainError(
      'generated_artifact_renderer_invalid',
      'Artifact renderer returned unsafe metadata',
    )
  }
  if (rendered.content.byteLength > dependencies.maxArtifactBytes) {
    throw new DomainError(
      'generated_artifact_too_large',
      'Generated artifact exceeds the configured size limit',
    )
  }

  return createGeneratedArtifact(dependencies, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    artifactId: deterministicArtifactId(
      request.workspaceId,
      request.runId,
      request.artifactType,
      request.idempotencyKey,
    ),
    runId: request.runId,
    artifactType: request.artifactType,
    filename: rendered.filename,
    mediaType: rendered.mediaType,
    content: rendered.content,
    expiresAt: expiresAt(dependencies.now(), dependencies.retentionDays),
  })
}
