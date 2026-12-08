import type { ActorContext } from '@devrunbook/application'
import { PlaybookPackageArchiveError } from '@devrunbook/artifacts'
import { ContentValidationError } from '@devrunbook/content'

import { handleAuthRequest } from '../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../server/authenticated-workspace-context'

const defaultMaximumArchiveBytes = 11 * 1024 * 1024

export interface PlaybookImportHttpService {
  import(
    actor: ActorContext,
    archive: Uint8Array,
  ): Promise<{
    readonly draft: {
      readonly playbookId: string
      readonly versionId: string
      readonly slug: string
      readonly semanticVersion: string
      readonly title: string
      readonly lifecycle: string
      readonly draftRevision: number
      readonly draftDigest: string
      readonly publishedAt: string | null
      readonly updatedAt: string
    }
    readonly etag: string
    readonly archiveSha256: string
  }>
}

export interface PlaybookImportRouteDependencies {
  readonly publicBaseUrl: string
  readonly maximumArchiveBytes?: number
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly service: PlaybookImportHttpService
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
): Response {
  return Response.json(
    {
      error: {
        code,
        message,
        requestId,
        ...(details === undefined ? {} : { details }),
      },
    },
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
    return errorResponse(
      error.code === 'authentication_required' ? 401 : 403,
      error.code,
      error.code === 'authentication_required'
        ? 'Authentication required'
        : 'Access denied',
      requestId,
    )
  }
  if (error instanceof PlaybookPackageArchiveError) {
    return errorResponse(
      error.code === 'playbook_archive_limit' ? 413 : 422,
      error.code,
      'Playbook package archive verification failed',
      requestId,
      [{ path: error.path, message: error.message }],
    )
  }
  if (error instanceof ContentValidationError) {
    return errorResponse(
      422,
      'playbook_validation_failed',
      'The playbook package failed validation',
      requestId,
      error.issues,
    )
  }
  const code =
    error !== null && typeof error === 'object' && 'code' in error
      ? String(error.code)
      : ''
  if (code === 'workspace_access_denied') {
    return errorResponse(403, code, 'Access denied', requestId)
  }
  if (code === 'private_playbook_draft_conflict') {
    return errorResponse(
      409,
      code,
      'This private playbook identity or version already exists',
      requestId,
    )
  }
  if (code === 'private_playbook_package_invalid') {
    return errorResponse(
      422,
      code,
      'The private playbook package is invalid',
      requestId,
    )
  }
  return errorResponse(
    503,
    'playbook_import_unavailable',
    'Playbook import is temporarily unavailable',
    requestId,
  )
}

export async function readPlaybookArchiveBody(
  request: Request,
  maximumBytes: number,
): Promise<Uint8Array> {
  if (request.headers.get('content-type') !== 'application/zip') {
    throw new PlaybookPackageArchiveError(
      'playbook_archive_invalid',
      'archive',
      'Content-Type must be application/zip',
    )
  }
  const declared = request.headers.get('content-length')
  if (
    declared !== null &&
    (!/^[0-9]+$/u.test(declared) || Number(declared) > maximumBytes)
  ) {
    throw new PlaybookPackageArchiveError(
      'playbook_archive_limit',
      'archive',
      'compressed archive limit exceeded',
    )
  }
  if (!request.body) {
    throw new PlaybookPackageArchiveError(
      'playbook_archive_invalid',
      'archive',
      'is required',
    )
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
      throw new PlaybookPackageArchiveError(
        'playbook_archive_limit',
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

export function handlePlaybookImport(
  request: Request,
  dependencies: PlaybookImportRouteDependencies,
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
        const actor = await dependencies.resolveContext(sameOriginRequest)
        const archive = await readPlaybookArchiveBody(
          sameOriginRequest,
          dependencies.maximumArchiveBytes ?? defaultMaximumArchiveBytes,
        )
        const imported = await dependencies.service.import(actor, archive)
        return Response.json(
          {
            playbookId: imported.draft.playbookId,
            versionId: imported.draft.versionId,
            slug: imported.draft.slug,
            semanticVersion: imported.draft.semanticVersion,
            title: imported.draft.title,
            lifecycle: imported.draft.lifecycle,
            draftRevision: imported.draft.draftRevision,
            draftDigest: imported.draft.draftDigest,
            publishedAt: imported.draft.publishedAt,
            updatedAt: imported.draft.updatedAt,
            archiveSha256: imported.archiveSha256,
          },
          {
            status: 201,
            headers: {
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
              ETag: imported.etag,
              Location: `/prompt-lab/${imported.draft.versionId}`,
            },
          },
        )
      } catch (error) {
        return mappedError(error, requestId)
      }
    },
    dependencies.publicBaseUrl,
    () =>
      errorResponse(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}
