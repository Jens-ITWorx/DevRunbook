import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
  type WorkspaceAuthorizationLookup,
} from '../auth/workspace-authorization'
import type { GeneratedRun } from './create-generated-run'

export interface GeneratedRunReader {
  findByIdForWorkspace(
    workspaceId: string,
    runId: string,
  ): Promise<GeneratedRun | null>
}

export interface GetGeneratedRunDependencies {
  readonly reader: GeneratedRunReader
  readonly workspaceAuthorization: WorkspaceAuthorizationLookup
}

export async function getGeneratedRun(
  dependencies: GetGeneratedRunDependencies,
  request: {
    readonly actor: AuthenticatedActor | null
    readonly workspaceId: string
    readonly runId: string
  },
): Promise<GeneratedRun | null> {
  await authorizeWorkspaceAction(dependencies.workspaceAuthorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action: 'read',
  })
  return dependencies.reader.findByIdForWorkspace(
    request.workspaceId,
    request.runId,
  )
}
