import { getPlaybookDetail } from '../../../../../lib/built-in-playbooks'
import {
  AuthenticatedWorkspaceContextError,
  resolveAuthenticatedWorkspaceContext,
} from '../../../../../server/authenticated-workspace-context'

export const dynamic = 'force-dynamic'

function object(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {}
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function strings(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function stacks(spec: Readonly<Record<string, unknown>>): readonly string[] {
  const compatibility = object(spec.compatibility)
  return [
    'languages',
    'frameworks',
    'packageManagers',
    'databases',
    'deploymentTypes',
  ].flatMap((field) => strings(compatibility[field]))
}

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const requestId = crypto.randomUUID()
  try {
    const actor = await resolveAuthenticatedWorkspaceContext(request)
    const { slug } = await context.params
    const detail = await getPlaybookDetail(slug, {
      workspaceId: actor.workspaceId,
      userId: actor.userId,
    })
    if (!detail?.current) {
      return Response.json(
        {
          error: {
            code: 'playbook_not_found',
            message: 'Playbook not found',
            requestId,
          },
        },
        { status: 404 },
      )
    }
    const manifest = object(detail.current.manifest)
    const metadata = object(manifest.metadata)
    const spec = object(manifest.spec)
    const autonomy = object(spec.autonomy)
    const quality = object(manifest.quality)
    return Response.json({
      id: detail.id,
      slug: detail.slug,
      title: string(metadata.title),
      summary: string(metadata.summary),
      category: string(metadata.category),
      source: detail.source,
      currentVersion: detail.current.version,
      lifecycle: detail.current.lifecycle,
      riskTier: string(metadata.riskTier),
      type: string(spec.type),
      defaultMode: string(spec.defaultMode),
      defaultAutonomy: string(autonomy.default),
      supportedModes: strings(spec.modes),
      autonomyMin: string(autonomy.min),
      autonomyMax: string(autonomy.max),
      stacks: stacks(spec),
      qualityStatus: string(quality.reviewStatus),
      publishedAt: detail.current.publishedAt,
      favorite: detail.favorite,
      tags: strings(metadata.tags),
      matchReasons: [],
      digest: detail.current.digest,
      current: detail.current,
      versions: detail.versions,
    })
  } catch (error) {
    if (error instanceof AuthenticatedWorkspaceContextError) {
      const status = error.code === 'authentication_required' ? 401 : 403
      return Response.json(
        {
          error: {
            code: error.code,
            message: error.message,
            requestId,
          },
        },
        { status },
      )
    }
    return Response.json(
      {
        error: {
          code: 'catalog_unavailable',
          message: 'The playbook catalog is temporarily unavailable',
          requestId,
        },
      },
      { status: 503 },
    )
  }
}
