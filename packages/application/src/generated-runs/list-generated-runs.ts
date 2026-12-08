import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
  type WorkspaceAuthorizationLookup,
} from '../auth/workspace-authorization'
import type { GeneratedRun } from './create-generated-run'

export interface GeneratedRunHistoryQuery {
  readonly cursor?: string | null
  readonly limit?: number
  readonly playbookSlug?: string
  readonly repositoryId?: string
}

export interface GeneratedRunPage {
  readonly items: readonly GeneratedRun[]
  readonly nextCursor: string | null
}

export interface GeneratedRunHistoryReader {
  listForWorkspace(
    workspaceId: string,
    query: GeneratedRunHistoryQuery,
  ): Promise<GeneratedRunPage>
}

export interface ListGeneratedRunsDependencies {
  readonly reader: GeneratedRunHistoryReader
  readonly workspaceAuthorization: WorkspaceAuthorizationLookup
}

export interface ListGeneratedRunsRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
  readonly query?: GeneratedRunHistoryQuery
}

export async function listGeneratedRuns(
  dependencies: ListGeneratedRunsDependencies,
  request: ListGeneratedRunsRequest,
): Promise<GeneratedRunPage> {
  await authorizeWorkspaceAction(dependencies.workspaceAuthorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action: 'read',
  })
  return dependencies.reader.listForWorkspace(
    request.workspaceId,
    request.query ?? {},
  )
}
