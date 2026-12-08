import { getPlaybookVersion } from '../../../../../../../lib/built-in-playbooks'
import {
  AuthenticatedWorkspaceContextError,
  resolveAuthenticatedWorkspaceContext,
} from '../../../../../../../server/authenticated-workspace-context'

export const dynamic = 'force-dynamic'

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string; version: string }> },
) {
  const requestId = crypto.randomUUID()
  try {
    const actor = await resolveAuthenticatedWorkspaceContext(request)
    const { slug, version } = await context.params
    const playbookVersion = await getPlaybookVersion(slug, version, {
      workspaceId: actor.workspaceId,
      userId: actor.userId,
    })
    if (!playbookVersion) {
      return Response.json(
        {
          error: {
            code: 'playbook_version_not_found',
            message: 'Playbook version not found',
            requestId,
          },
        },
        { status: 404 },
      )
    }
    return Response.json(playbookVersion)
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
