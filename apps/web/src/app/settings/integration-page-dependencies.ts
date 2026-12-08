import type {
  ActorContext,
  ForgeCapabilityName,
  ForgeCapabilityState,
  SafeGiteaIntegration,
} from '@devrunbook/application'

import type {
  CapabilityState,
  GiteaIntegrationDetailPresentation,
  GiteaIntegrationSummaryPresentation,
  IntegrationCapabilityPresentation,
  IntegrationHealthState,
  IntegrationMutationActions,
  RepositoryDiscoveryPresentation,
} from '../../components/integrations/integration-presentation-model'
import { getGiteaIntegrationServer } from '../../server/gitea-integrations'

export interface IntegrationDetailPagePresentation {
  readonly integration: GiteaIntegrationDetailPresentation
  readonly discovery: RepositoryDiscoveryPresentation
  readonly nextPageHref: string | null
}

export interface IntegrationPageDependencies {
  readonly actions: IntegrationMutationActions
  list(
    actor: ActorContext,
  ): Promise<readonly GiteaIntegrationSummaryPresentation[]>
  detail(
    actor: ActorContext,
    integrationId: string,
    cursor: string | null,
  ): Promise<IntegrationDetailPagePresentation>
}

const capabilityMetadata: Readonly<
  Record<ForgeCapabilityName, { label: string; description: string }>
> = {
  'repository-list': {
    label: 'Repository discovery',
    description: 'List repositories visible to the authenticated identity.',
  },
  'repository-metadata': {
    label: 'Repository metadata',
    description: 'Read identity, default branch and archive state.',
  },
  branches: {
    label: 'Branches',
    description: 'Read branch names, revisions and protection markers.',
  },
  tags: { label: 'Tags', description: 'Read repository tag names.' },
  releases: {
    label: 'Releases',
    description: 'Read release names for bounded repository evidence.',
  },
  contents: {
    label: 'Contents',
    description: 'Read bounded files used by repository intelligence.',
  },
  'branch-protection': {
    label: 'Branch protection',
    description: 'Read protection settings when the server permits it.',
  },
  templates: {
    label: 'Templates',
    description: 'Detect repository contribution and issue templates.',
  },
  workflows: {
    label: 'Workflows',
    description: 'Read workflow metadata without running workflows.',
  },
  topics: {
    label: 'Topics',
    description: 'Read repository classification topics.',
  },
  languages: {
    label: 'Languages',
    description: 'Read the server-provided language summary.',
  },
  permissions: {
    label: 'Permissions',
    description: 'Confirm the effective read permission boundary.',
  },
}

function health(value: SafeGiteaIntegration): IntegrationHealthState {
  if (value.status === 'disabled') return 'disabled'
  if (value.healthCode === 'AUTH_INVALID') return 'authentication-failed'
  if (value.healthCode === 'PERMISSION_MISSING') return 'permission-limited'
  if (
    value.healthCode === 'NETWORK_BLOCKED' ||
    value.healthCode === 'TLS_ERROR' ||
    value.healthCode === 'REMOTE_UNAVAILABLE' ||
    value.healthCode === 'RATE_LIMITED'
  ) {
    return 'remote-unavailable'
  }
  return value.status === 'healthy' ? 'healthy' : 'degraded'
}

function summary(
  value: SafeGiteaIntegration,
  repositoryCount = 0,
): GiteaIntegrationSummaryPresentation {
  return {
    id: value.id,
    displayName: value.displayName,
    baseUrl: value.baseUrl,
    health: health(value),
    serverVersion: value.serverVersion,
    lastCheckedAt: value.lastCheckedAt,
    repositoryCount,
  }
}

function capability(
  id: ForgeCapabilityName,
  state: ForgeCapabilityState,
): IntegrationCapabilityPresentation {
  return {
    id,
    ...capabilityMetadata[id],
    state: state.replace('_', '-') as CapabilityState,
  }
}

function detail(
  value: SafeGiteaIntegration,
  importedRepositories: GiteaIntegrationDetailPresentation['importedRepositories'],
): GiteaIntegrationDetailPresentation {
  return {
    ...summary(value, importedRepositories.length),
    safeIdentity: value.remoteIdentity?.login ?? null,
    tokenLastFour: value.secretLastFour,
    capabilities: Object.entries(value.capabilities).map(([id, state]) =>
      capability(id as ForgeCapabilityName, state),
    ),
    warnings: value.healthCode ? [value.healthCode.replaceAll('_', ' ')] : [],
    importedRepositories,
  }
}

export function createIntegrationPageDependencies(): IntegrationPageDependencies {
  const server = getGiteaIntegrationServer()
  return {
    actions: {
      create: '/api/v1/integrations/gitea',
      test: null,
      discover: null,
      importRepository: null,
    },
    async list(actor) {
      const integrations = await server.list(actor)
      return Promise.all(
        integrations.map(async (integration) =>
          summary(
            integration,
            (await server.listImportedRepositories(actor, integration.id))
              .length,
          ),
        ),
      )
    },
    async detail(actor, integrationId, cursor) {
      const integration = await server.get(actor, integrationId)
      const imported = await server.listImportedRepositories(
        actor,
        integrationId,
      )
      const importedByExternalId = new Map(
        imported.map((repository) => [repository.externalId, repository.id]),
      )
      let discovery: RepositoryDiscoveryPresentation
      try {
        const page = await server.discover(actor, integrationId, {
          cursor,
          limit: 50,
        })
        discovery = {
          status: 'ready',
          items: page.items.map((repository) => ({
            externalId: repository.externalId,
            owner: repository.owner,
            name: repository.name,
            defaultBranch: repository.defaultBranch,
            archived: repository.archived,
            importedRepositoryId:
              importedByExternalId.get(repository.externalId) ?? null,
          })),
          nextCursor: page.nextCursor,
        }
      } catch {
        discovery = {
          status: 'unavailable',
          items: [],
          nextCursor: null,
          message:
            'Gitea discovery is unavailable. Existing local data is unchanged.',
        }
      }
      const retained =
        integration.status !== 'healthy' || discovery.status !== 'ready'
      const importedPresentation = imported.map((repository) => ({
        id: repository.id,
        displayName: repository.displayName,
        defaultBranch: repository.defaultBranch,
        snapshotState:
          repository.latestSnapshotState === 'complete'
            ? ('complete' as const)
            : repository.latestSnapshotState === 'collecting'
              ? ('collecting' as const)
              : ('failed' as const),
        lastSnapshotAt: repository.latestSnapshotAt,
        lastSnapshotRetained: retained && repository.hasCompletedSnapshot,
      }))
      return {
        integration: detail(integration, importedPresentation),
        discovery,
        nextPageHref: discovery.nextCursor
          ? `/settings/integrations/gitea/${encodeURIComponent(integrationId)}?cursor=${encodeURIComponent(discovery.nextCursor)}`
          : null,
      }
    },
  }
}

let productionDependencies: IntegrationPageDependencies | undefined

export function getIntegrationPageDependencies(): IntegrationPageDependencies {
  productionDependencies ??= createIntegrationPageDependencies()
  return productionDependencies
}
