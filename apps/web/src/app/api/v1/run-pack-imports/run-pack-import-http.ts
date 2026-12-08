import type { ActorContext } from '@devrunbook/application'
import { RunPackError } from '@devrunbook/artifacts'

import { handleAuthRequest } from '../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../server/authenticated-workspace-context'
import type { VerifiedRunPackImport } from '../../../../server/run-pack-imports'

const defaultMaximumArchiveBytes = 10 * 1024 * 1024

export interface RunPackImportHttpService {
  verify(
    actor: ActorContext,
    archive: Uint8Array,
  ): Promise<VerifiedRunPackImport>
}

export interface RunPackImportRouteDependencies {
  readonly publicBaseUrl: string
  readonly maximumArchiveBytes?: number
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly service: RunPackImportHttpService
}

function response(
  status: number,
  code: string,
  message: string,
  requestId: string,
): Response {
  return Response.json(
    { error: { code, message, requestId } },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  )
}

function mappedError(error: unknown, requestId: string): Response {
  if (error instanceof AuthenticatedWorkspaceContextError) {
    return response(
      error.code === 'authentication_required' ? 401 : 403,
      error.code,
      error.code === 'authentication_required'
        ? 'Authentication required'
        : 'Access denied',
      requestId,
    )
  }
  if (error instanceof RunPackError) {
    return response(
      error.code === 'run_pack_archive_limit' ? 413 : 422,
      error.code,
      'Run Pack verification failed',
      requestId,
    )
  }
  const code =
    error !== null && typeof error === 'object' && 'code' in error
      ? String(error.code)
      : ''
  if (code === 'generated_run_not_found') {
    return response(404, code, 'Historical run not found', requestId)
  }
  if (code === 'run_pack_historical_identity_mismatch') {
    return response(
      409,
      code,
      'Run Pack does not match its historical run',
      requestId,
    )
  }
  return response(
    503,
    'run_pack_verification_unavailable',
    'Run Pack verification is temporarily unavailable',
    requestId,
  )
}

async function readArchive(
  request: Request,
  maximumBytes: number,
): Promise<Uint8Array> {
  if (request.headers.get('content-type') !== 'application/zip') {
    throw new RunPackError(
      'run_pack_archive_invalid',
      'archive',
      'Content-Type must be application/zip',
    )
  }
  const declared = request.headers.get('content-length')
  if (
    declared !== null &&
    (!/^[0-9]+$/u.test(declared) || Number(declared) > maximumBytes)
  ) {
    throw new RunPackError(
      'run_pack_archive_limit',
      'archive',
      'compressed archive limit exceeded',
    )
  }
  if (!request.body) {
    throw new RunPackError('run_pack_archive_invalid', 'archive', 'is required')
  }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maximumBytes) {
      await reader.cancel()
      throw new RunPackError(
        'run_pack_archive_limit',
        'archive',
        'compressed archive limit exceeded',
      )
    }
    chunks.push(value)
  }
  const archive = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    archive.set(chunk, offset)
    offset += chunk.byteLength
  }
  return archive
}

export function handleVerifyRunPackImport(
  request: Request,
  dependencies: RunPackImportRouteDependencies,
): Promise<Response> {
  const requestId = crypto.randomUUID()
  return handleAuthRequest(
    request,
    async (sameOriginRequest) => {
      if (
        sameOriginRequest.headers.get('origin') !==
        new URL(dependencies.publicBaseUrl).origin
      ) {
        return response(
          403,
          'invalid_origin',
          'Invalid request origin',
          requestId,
        )
      }
      try {
        const actor = await dependencies.resolveContext(sameOriginRequest)
        const archive = await readArchive(
          sameOriginRequest,
          dependencies.maximumArchiveBytes ?? defaultMaximumArchiveBytes,
        )
        const verified = await dependencies.service.verify(actor, archive)
        return Response.json(verified, {
          headers: {
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      } catch (error) {
        return mappedError(error, requestId)
      }
    },
    dependencies.publicBaseUrl,
    () => response(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}
