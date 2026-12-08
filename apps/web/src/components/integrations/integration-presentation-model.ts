export type IntegrationHealthState =
  | 'healthy'
  | 'degraded'
  | 'authentication-failed'
  | 'permission-limited'
  | 'remote-unavailable'
  | 'disabled'

export type CapabilityState =
  'supported' | 'unsupported' | 'forbidden' | 'temporarily-unavailable'

export interface IntegrationCapabilityPresentation {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly state: CapabilityState
}

export interface GiteaIntegrationSummaryPresentation {
  readonly id: string
  readonly displayName: string
  readonly baseUrl: string
  readonly health: IntegrationHealthState
  readonly serverVersion: string | null
  readonly lastCheckedAt: string | null
  readonly repositoryCount: number
}

export interface ImportedRepositoryPresentation {
  readonly id: string
  readonly displayName: string
  readonly defaultBranch: string | null
  readonly snapshotState:
    'collecting' | 'complete' | 'partially-failed' | 'failed'
  readonly lastSnapshotAt: string | null
  readonly lastSnapshotRetained: boolean
}

export interface GiteaIntegrationDetailPresentation extends GiteaIntegrationSummaryPresentation {
  readonly safeIdentity: string | null
  readonly tokenLastFour: string | null
  readonly capabilities: readonly IntegrationCapabilityPresentation[]
  readonly warnings: readonly string[]
  readonly importedRepositories: readonly ImportedRepositoryPresentation[]
}

export interface ExternalRepositoryPresentation {
  readonly externalId: string
  readonly owner: string
  readonly name: string
  readonly defaultBranch: string | null
  readonly archived: boolean
  readonly importedRepositoryId: string | null
}

export interface RepositoryDiscoveryPresentation {
  readonly status: 'ready' | 'degraded' | 'unavailable'
  readonly items: readonly ExternalRepositoryPresentation[]
  readonly nextCursor: string | null
  readonly message?: string
}

export interface IntegrationMutationActions {
  readonly create: string | null
  readonly test: string | null
  readonly discover: string | null
  readonly importRepository: string | null
}
