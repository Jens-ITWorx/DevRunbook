import type { ActorContext, PlaybookCollection } from '@devrunbook/application'

import { handleAuthRequest } from '../../../../auth/csrf'
import { AuthenticatedWorkspaceContextError } from '../../../../server/authenticated-workspace-context'

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const maximumBodyBytes = 4096

export interface CollectionRouteDependencies {
  readonly publicBaseUrl: string
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly list: (actor: ActorContext) => Promise<readonly PlaybookCollection[]>
  readonly create: (
    actor: ActorContext,
    input: { readonly name: unknown; readonly description?: unknown },
  ) => Promise<PlaybookCollection>
  readonly mutateItem: (input: {
    readonly actor: ActorContext
    readonly collectionId: string
    readonly playbookId: string
    readonly mutation: 'add' | 'remove'
  }) => Promise<void>
}

function error(
  status: number,
  code: string,
  message: string,
  requestId: string,
) {
  return Response.json({ error: { code, message, requestId } }, { status })
}

function codeOf(value: unknown): unknown {
  return value !== null && typeof value === 'object' && 'code' in value
    ? value.code
    : undefined
}

function mappedError(caught: unknown, requestId: string): Response {
  const code = codeOf(caught)
  if (caught instanceof AuthenticatedWorkspaceContextError) {
    return error(
      code === 'authentication_required' ? 401 : 403,
      caught.code,
      code === 'authentication_required'
        ? 'Authentication required'
        : 'Access denied',
      requestId,
    )
  }
  if (code === 'collection_target_not_found') {
    return error(404, String(code), 'Collection target not found', requestId)
  }
  if (code === 'collection_name_conflict') {
    return error(409, String(code), 'Collection name already exists', requestId)
  }
  if (
    code === 'collection_name_invalid' ||
    code === 'collection_description_invalid' ||
    code === 'collection_request_invalid'
  ) {
    return error(422, String(code), 'Collection request is invalid', requestId)
  }
  return error(
    503,
    'collection_service_unavailable',
    'Collection service is temporarily unavailable',
    requestId,
  )
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function parseCreateRequest(request: Request) {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0]
  const contentLength = request.headers.get('content-length')
  if (contentType !== 'application/json') {
    throw { code: 'collection_request_invalid' }
  }
  if (
    contentLength !== null &&
    (!/^\d+$/u.test(contentLength) || Number(contentLength) > maximumBodyBytes)
  ) {
    throw { code: 'collection_request_invalid' }
  }
  const body = await request.text()
  if (new TextEncoder().encode(body).length > maximumBodyBytes) {
    throw { code: 'collection_request_invalid' }
  }
  let value: unknown
  try {
    value = JSON.parse(body) as unknown
  } catch {
    throw { code: 'collection_request_invalid' }
  }
  if (!plainObject(value)) throw { code: 'collection_request_invalid' }
  const keys = Object.keys(value)
  if (keys.some((key) => key !== 'name' && key !== 'description')) {
    throw { code: 'collection_request_invalid' }
  }
  return { name: value.name, description: value.description }
}

function mutationBoundary(
  request: Request,
  dependencies: CollectionRouteDependencies,
  requestId: string,
  operation: (safeRequest: Request) => Promise<Response>,
) {
  return handleAuthRequest(
    request,
    (safeRequest) => {
      if (
        safeRequest.headers.get('origin') !==
        new URL(dependencies.publicBaseUrl).origin
      ) {
        return Promise.resolve(
          error(403, 'invalid_origin', 'Invalid request origin', requestId),
        )
      }
      return operation(safeRequest)
    },
    dependencies.publicBaseUrl,
    () => error(403, 'invalid_origin', 'Invalid request origin', requestId),
  )
}

export async function handleListCollections(
  request: Request,
  dependencies: CollectionRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  try {
    const actor = await dependencies.resolveContext(request)
    return Response.json(await dependencies.list(actor), {
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (caught) {
    return mappedError(caught, requestId)
  }
}

export function handleCreateCollection(
  request: Request,
  dependencies: CollectionRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return mutationBoundary(
    request,
    dependencies,
    requestId,
    async (safeRequest) => {
      try {
        const actor = await dependencies.resolveContext(safeRequest)
        const created = await dependencies.create(
          actor,
          await parseCreateRequest(safeRequest),
        )
        return Response.json(created, {
          status: 201,
          headers: { 'Cache-Control': 'no-store' },
        })
      } catch (caught) {
        return mappedError(caught, requestId)
      }
    },
  )
}

export function handleCollectionItemMutation(
  request: Request,
  collectionId: string,
  playbookId: string,
  mutation: 'add' | 'remove',
  dependencies: CollectionRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  return mutationBoundary(
    request,
    dependencies,
    requestId,
    async (safeRequest) => {
      try {
        if (!uuidPattern.test(collectionId) || !uuidPattern.test(playbookId)) {
          return error(
            404,
            'collection_target_not_found',
            'Collection target not found',
            requestId,
          )
        }
        const actor = await dependencies.resolveContext(safeRequest)
        await dependencies.mutateItem({
          actor,
          collectionId,
          playbookId,
          mutation,
        })
        return new Response(null, { status: 204 })
      } catch (caught) {
        return mappedError(caught, requestId)
      }
    },
  )
}
