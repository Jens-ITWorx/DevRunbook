import type { ActorContext } from '@devrunbook/application'

import { searchPlaybooks } from '../../../../lib/built-in-playbooks'
import {
  AuthenticatedWorkspaceContextError,
  resolveAuthenticatedWorkspaceContext,
} from '../../../../server/authenticated-workspace-context'
import {
  decodePlaybookCursor,
  encodePlaybookCursor,
  parsePlaybookQuery,
  PlaybookQueryError,
} from './playbook-query'

export const dynamic = 'force-dynamic'

function facets(
  items: readonly {
    category: string
    riskTier: string
    lifecycle: string
    source: string
    type: string
    supportedModes: readonly string[]
    autonomyMin: string
    autonomyMax: string
    stacks: readonly string[]
    qualityStatus: string
  }[],
) {
  const count = (values: readonly string[]): Readonly<Record<string, number>> =>
    Object.fromEntries(
      [...new Set(values)]
        .sort()
        .map((value) => [
          value,
          values.filter((item) => item === value).length,
        ]),
    )
  return {
    category: count(items.map((item) => item.category)),
    type: count(items.map((item) => item.type)),
    mode: count(items.flatMap((item) => item.supportedModes)),
    autonomy: count(
      items.flatMap((item) => [item.autonomyMin, item.autonomyMax]),
    ),
    riskTier: count(items.map((item) => item.riskTier)),
    stack: count(items.flatMap((item) => item.stacks)),
    lifecycle: count(items.map((item) => item.lifecycle)),
    quality: count(items.map((item) => item.qualityStatus)),
    source: count(items.map((item) => item.source)),
  }
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: readonly Readonly<Record<string, string>>[],
) {
  return Response.json(
    {
      error: {
        code,
        message,
        requestId,
        ...(details ? { details } : {}),
      },
    },
    { status },
  )
}

export interface ListPlaybooksRouteDependencies {
  readonly resolveContext: (request: Request) => Promise<ActorContext>
  readonly search: typeof searchPlaybooks
}

const productionDependencies: ListPlaybooksRouteDependencies = {
  resolveContext: resolveAuthenticatedWorkspaceContext,
  search: searchPlaybooks,
}

export async function handleListPlaybooks(
  request: Request,
  dependencies: ListPlaybooksRouteDependencies,
) {
  const requestId = crypto.randomUUID()
  try {
    const context = await dependencies.resolveContext(request)
    const parsed = parsePlaybookQuery(request.url)
    const scope = { workspaceId: context.workspaceId, userId: context.userId }
    const [matching, accessible] = await Promise.all([
      dependencies.search(parsed.catalog, scope),
      dependencies.search({}, scope),
    ])
    const offset = decodePlaybookCursor(parsed.cursor)
    if (offset > matching.length) {
      throw new PlaybookQueryError('cursor is outside the result set')
    }
    const items = matching.slice(offset, offset + parsed.limit)
    const nextOffset = offset + items.length
    const nextCursor =
      nextOffset < matching.length ? encodePlaybookCursor(nextOffset) : null
    return Response.json({
      items,
      nextCursor,
      facets: facets(accessible),
      search: { status: 'ready', total: matching.length },
    })
  } catch (error) {
    if (error instanceof PlaybookQueryError) {
      return errorResponse(
        422,
        'validation_failed',
        'Playbook query is invalid',
        requestId,
        [{ path: 'query', rule: 'governed-query', message: error.message }],
      )
    }
    if (error instanceof AuthenticatedWorkspaceContextError) {
      const status = error.code === 'authentication_required' ? 401 : 403
      return errorResponse(status, error.code, error.message, requestId)
    }
    return errorResponse(
      503,
      'catalog_unavailable',
      'The playbook catalog is temporarily unavailable',
      requestId,
    )
  }
}

export async function GET(request: Request) {
  return handleListPlaybooks(request, productionDependencies)
}
