import type {
  ActorContext,
  GeneratedArtifactDownload,
  StoreGeneratedArtifactResult,
  SynchronousRunArtifactType,
} from '@devrunbook/application'

import { handleAuthRequest } from '../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../server/authenticated-workspace-context'
import { parseStrictJson } from '../compositions/drafts/composition-draft-http'

const maximumRequestBytes = 4_096
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const artifactTypes = new Set<SynchronousRunArtifactType>([
  'prompt_text',
  'markdown',
  'run_pack_zip',
  'agents_suggestion',
])

export interface GeneratedArtifactHttpService {
  create(
    actor: ActorContext,
    runId: string,
    artifactType: SynchronousRunArtifactType,
    idempotencyKey: string,
  ): Promise<StoreGeneratedArtifactResult>
  download(
    actor: ActorContext,
    artifactId: string,
  ): Promise<GeneratedArtifactDownload>
}

export interface GeneratedArtifactRouteDependencies {
  readonly publicBaseUrl: string
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly service: GeneratedArtifactHttpService
}

interface ErrorLike {
  readonly code: string
}

function errorLike(value: unknown): ErrorLike | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const candidate = value as Readonly<Record<string, unknown>>
  return typeof candidate.code === 'string' ? { code: candidate.code } : null
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return Response.json(
    { error: { code, message, requestId } },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...headers,
      },
    },
  )
}

function mappedError(caught: unknown, requestId: string): Response {
  if (caught instanceof AuthenticatedWorkspaceContextError) {
    return errorResponse(
      caught.code === 'authentication_required' ? 401 : 403,
      caught.code,
      caught.code === 'authentication_required'
        ? 'Authentication required'
        : 'Access denied',
      requestId,
    )
  }
  const error = errorLike(caught)
  if (error?.code === 'authentication_required') {
    return errorResponse(401, error.code, 'Authentication required', requestId)
  }
  if (error?.code === 'workspace_access_denied') {
    return errorResponse(403, error.code, 'Access denied', requestId)
  }
  if (
    error?.code === 'generated_artifact_not_found' ||
    error?.code === 'generated_artifact_run_not_found'
  ) {
    return errorResponse(404, error.code, 'Resource not found', requestId)
  }
  if (
    error?.code === 'generated_artifact_request_invalid' ||
    error?.code === 'generated_artifact_type_invalid' ||
    error?.code === 'generated_artifact_idempotency_key_invalid' ||
    error?.code === 'generated_artifact_source_unavailable' ||
    error?.code === 'agents_suggestion_profile_unavailable'
  ) {
    return errorResponse(
      422,
      error.code,
      'Artifact request is invalid',
      requestId,
    )
  }
  if (error?.code === 'generated_artifact_request_too_large') {
    return errorResponse(
      413,
      error.code,
      'Artifact request is too large',
      requestId,
    )
  }
  if (error?.code === 'generated_artifact_too_large') {
    return errorResponse(
      413,
      error.code,
      'Generated artifact is too large',
      requestId,
    )
  }
  if (
    error?.code === 'generated_artifact_idempotency_conflict' ||
    error?.code === 'generated_artifact_store_invariant_failed'
  ) {
    return errorResponse(
      409,
      error.code,
      'Idempotency key is associated with a different artifact request',
      requestId,
    )
  }
  if (error?.code === 'generated_artifact_renderer_unavailable') {
    return errorResponse(
      503,
      error.code,
      'Requested artifact generation is temporarily unavailable',
      requestId,
      { 'Retry-After': '30' },
    )
  }
  if (error?.code === 'generated_artifact_expired') {
    return errorResponse(410, error.code, 'Artifact has expired', requestId)
  }
  return errorResponse(
    503,
    'generated_artifact_service_unavailable',
    'Artifact service is temporarily unavailable',
    requestId,
  )
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  )
}

async function readRequestBody(request: Request): Promise<string> {
  const contentType = request.headers.get('content-type')
  if (
    !contentType ||
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(contentType)
  ) {
    throw Object.assign(new Error('Unsupported content type'), {
      code: 'generated_artifact_request_too_large',
    })
  }
  const declared = request.headers.get('content-length')
  if (
    declared !== null &&
    (!/^[0-9]+$/u.test(declared) || Number(declared) > maximumRequestBytes)
  ) {
    throw Object.assign(new Error('Artifact request is too large'), {
      code: 'generated_artifact_request_invalid',
    })
  }
  if (!request.body) {
    throw Object.assign(new Error('Artifact request body is required'), {
      code: 'generated_artifact_request_invalid',
    })
  }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maximumRequestBytes) {
      await reader.cancel()
      throw Object.assign(new Error('Artifact request is too large'), {
        code: 'generated_artifact_request_too_large',
      })
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw Object.assign(new Error('Artifact request must be valid UTF-8'), {
      code: 'generated_artifact_request_invalid',
    })
  }
}

async function artifactType(
  request: Request,
): Promise<SynchronousRunArtifactType> {
  let value: unknown
  try {
    value = parseStrictJson(await readRequestBody(request))
  } catch (caught) {
    const parsed = errorLike(caught)
    if (parsed?.code.startsWith('generated_artifact_request_')) throw caught
    throw Object.assign(new Error('Artifact request must contain valid JSON'), {
      code: 'generated_artifact_request_invalid',
    })
  }
  if (
    !plainObject(value) ||
    Object.keys(value).length !== 1 ||
    !('type' in value) ||
    typeof value.type !== 'string' ||
    !artifactTypes.has(value.type as SynchronousRunArtifactType)
  ) {
    throw Object.assign(new Error('Artifact type is invalid'), {
      code: 'generated_artifact_request_invalid',
    })
  }
  return value.type as SynchronousRunArtifactType
}

function assertIdentifier(value: string, code: string): void {
  if (!uuidPattern.test(value)) {
    throw Object.assign(new Error('Resource not found'), { code })
  }
}

function idempotencyKey(request: Request): string {
  const value = request.headers.get('idempotency-key')
  if (
    !value ||
    value.length > 255 ||
    value.trim() !== value ||
    /[\0\r\n]/u.test(value)
  ) {
    throw Object.assign(new Error('Invalid idempotency key'), {
      code: 'generated_artifact_idempotency_key_invalid',
    })
  }
  return value
}

function artifactEnvelope(result: StoreGeneratedArtifactResult) {
  const artifact = result.artifact
  return {
    id: artifact.id,
    runId: artifact.runId,
    type: artifact.artifactType,
    filename: artifact.filename,
    mediaType: artifact.mediaType,
    sizeBytes: Number(artifact.sizeBytes),
    sha256: artifact.sha256,
    expiresAt: artifact.expiresAt,
    createdAt: artifact.createdAt,
    downloadUrl: `/api/v1/artifacts/${artifact.id}/download`,
  }
}

function contentType(download: GeneratedArtifactDownload): string {
  const expected: Partial<
    Record<typeof download.artifact.artifactType, string>
  > = {
    prompt_text: 'text/plain; charset=utf-8',
    markdown: 'text/markdown; charset=utf-8',
    run_pack_zip: 'application/zip',
    agents_suggestion: 'text/markdown; charset=utf-8',
    support_bundle: 'application/zip',
  }
  const mediaType = expected[download.artifact.artifactType]
  if (!mediaType || download.artifact.mediaType !== mediaType) {
    throw Object.assign(new Error('Unsafe artifact media type'), {
      code: 'generated_artifact_integrity_failed',
    })
  }
  return mediaType
}

function asciiFilename(filename: string): string {
  const safe = filename
    .replace(/[^\x20-\x7e]/gu, '_')
    .replace(/["\\]/gu, '_')
    .slice(0, 180)
  return safe || 'devrunbook-artifact'
}

export function contentDisposition(filename: string): string {
  const encoded = encodeURIComponent(filename).replace(
    /[!'()*]/gu,
    (value) => `%${value.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `attachment; filename="${asciiFilename(filename)}"; filename*=UTF-8''${encoded}`
}

export function handleCreateGeneratedArtifact(
  request: Request,
  runId: string,
  dependencies: GeneratedArtifactRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      if (
        sameOriginRequest.headers.get('origin') !==
        new URL(dependencies.publicBaseUrl).origin
      ) {
        return errorResponse(
          403,
          'invalid_origin',
          'Invalid request origin',
          requestId,
        )
      }
      try {
        assertIdentifier(runId, 'generated_artifact_run_not_found')
        const actor = await dependencies.resolveContext(sameOriginRequest)
        const key = idempotencyKey(sameOriginRequest)
        const type = await artifactType(sameOriginRequest)
        const result = await dependencies.service.create(
          actor,
          runId,
          type,
          key,
        )
        return Response.json(artifactEnvelope(result), {
          status: result.created ? 201 : 200,
          headers: {
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            Location: `/api/v1/artifacts/${result.artifact.id}/download`,
            ...(result.created ? {} : { 'Idempotency-Replayed': 'true' }),
          },
        })
      } catch (caught) {
        return mappedError(caught, requestId)
      }
    },
    dependencies.publicBaseUrl,
    () =>
      errorResponse(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}

export async function handleDownloadGeneratedArtifact(
  request: Request,
  artifactId: string,
  dependencies: GeneratedArtifactRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  try {
    assertIdentifier(artifactId, 'generated_artifact_not_found')
    const actor = await dependencies.resolveContext(request)
    const download = await dependencies.service.download(actor, artifactId)
    const body = download.content.buffer.slice(
      download.content.byteOffset,
      download.content.byteOffset + download.content.byteLength,
    ) as ArrayBuffer
    return new Response(body, {
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type': contentType(download),
        'Content-Length': String(download.content.byteLength),
        'Content-Disposition': contentDisposition(download.artifact.filename),
        'X-Content-Type-Options': 'nosniff',
        'X-DevRunbook-Artifact-SHA256': download.artifact.sha256,
      },
    })
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}
