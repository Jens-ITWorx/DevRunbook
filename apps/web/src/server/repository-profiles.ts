import {
  appendRepositoryProfileRevision,
  createManualRepository,
  exportCurrentRepositoryProfile,
  getCurrentRepositoryProfile,
  getRepository,
  listRepositories,
  type ActorContext,
  type RepositoryListQuery,
} from '@devrunbook/application'
import {
  DrizzleRepositoryStore,
  DrizzleWorkspaceAuthorizationLookup,
} from '@devrunbook/db'

export function createRepositoryProfileServer(
  now: () => Date = () => new Date(),
) {
  const dependencies = {
    authorization: new DrizzleWorkspaceAuthorizationLookup(),
    store: new DrizzleRepositoryStore(),
    now,
  }
  const request = (actor: ActorContext) => ({
    actor: { userId: actor.userId },
    workspaceId: actor.workspaceId,
  })
  return {
    list(actor: ActorContext, query: RepositoryListQuery) {
      return listRepositories(dependencies, { ...request(actor), query })
    },
    get(actor: ActorContext, repositoryId: string) {
      return getRepository(dependencies, {
        ...request(actor),
        repositoryId,
      })
    },
    create(actor: ActorContext, displayName: string, profileDraft: unknown) {
      return createManualRepository(dependencies, {
        ...request(actor),
        displayName,
        profileDraft,
      })
    },
    getProfile(actor: ActorContext, repositoryId: string) {
      return getCurrentRepositoryProfile(dependencies, {
        ...request(actor),
        repositoryId,
      })
    },
    putProfile(
      actor: ActorContext,
      repositoryId: string,
      expectedEtag: string,
      profileDraft: unknown,
    ) {
      return appendRepositoryProfileRevision(dependencies, {
        ...request(actor),
        repositoryId,
        expectedEtag,
        profileDraft,
      })
    },
    exportProfile(
      actor: ActorContext,
      repositoryId: string,
      format: 'json' | 'yaml',
    ) {
      return exportCurrentRepositoryProfile(dependencies, {
        ...request(actor),
        repositoryId,
        format,
      })
    },
  }
}

export type RepositoryProfileServer = ReturnType<
  typeof createRepositoryProfileServer
>

let productionServer: RepositoryProfileServer | undefined

export function getRepositoryProfileServer(): RepositoryProfileServer {
  productionServer ??= createRepositoryProfileServer()
  return productionServer
}

/**
 * Server Component boundary for repository list pages. The page supplies the
 * context it already resolved, while the application layer independently
 * reauthorizes the workspace before reading from the store.
 */
export function listRepositoriesForPage(
  actor: ActorContext,
  query: RepositoryListQuery = {},
) {
  return getRepositoryProfileServer().list(actor, query)
}

/** Server Component boundary for repository detail pages. */
export function getRepositoryForPage(
  actor: ActorContext,
  repositoryId: string,
) {
  return getRepositoryProfileServer().get(actor, repositoryId)
}

/** Server Component boundary for the immutable current profile view. */
export function getCurrentRepositoryProfileForPage(
  actor: ActorContext,
  repositoryId: string,
) {
  return getRepositoryProfileServer().getProfile(actor, repositoryId)
}
