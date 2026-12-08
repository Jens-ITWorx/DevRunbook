export type ForgeCapabilityName =
  | 'repositories'
  | 'repository-metadata'
  | 'branches'
  | 'tags'
  | 'releases'
  | 'contents'
  | 'branch-protection'
  | 'templates'
  | 'workflows'
  | 'topics'
  | 'languages'
  | 'permissions'

export type ForgeCapabilityStatus =
  'supported' | 'unsupported' | 'forbidden' | 'temporarily-unavailable'

export interface ForgeCapabilityState {
  readonly status: ForgeCapabilityStatus
  readonly checkedAt: string
  readonly errorCode?: ForgeSafeErrorCode
}

export type ForgeSafeErrorCode =
  | 'AUTH_INVALID'
  | 'PERMISSION_MISSING'
  | 'CAPABILITY_UNSUPPORTED'
  | 'RATE_LIMITED'
  | 'NETWORK_BLOCKED'
  | 'TLS_ERROR'
  | 'REMOTE_UNAVAILABLE'
  | 'CONTENT_TOO_LARGE'
  | 'RESPONSE_INVALID'

export interface ForgeRepositoryRef {
  readonly owner: string
  readonly name: string
}

export interface ForgeRepository extends ForgeRepositoryRef {
  readonly id: string
  readonly fullName: string
  readonly defaultBranch: string | null
  readonly archived: boolean
  readonly private: boolean
  readonly htmlUrl: string | null
}

export interface ForgeRepositoryPage {
  readonly items: readonly ForgeRepository[]
  readonly nextCursor: string | null
}

export interface ForgeBranch {
  readonly name: string
  readonly commitSha: string
  readonly protected: boolean | null
}

export interface ForgeTreeEntry {
  readonly path: string
  readonly kind: 'file' | 'directory' | 'other'
  readonly sha: string | null
  readonly size: number | null
}

export interface ForgeFile {
  readonly path: string
  readonly sha: string | null
  readonly size: number
  readonly bytes: Uint8Array
}

export interface ForgeConnectionResult {
  readonly serverVersion: string
  readonly identity: { readonly id: string; readonly login: string }
  readonly capabilities: Readonly<
    Partial<Record<ForgeCapabilityName, ForgeCapabilityState>>
  >
}

export interface ForgeAdapter {
  testConnection(): Promise<ForgeConnectionResult>
  getCapabilities(
    repository: ForgeRepositoryRef,
  ): Promise<Readonly<Record<ForgeCapabilityName, ForgeCapabilityState>>>
  listRepositories(
    cursor?: string | null,
    query?: string,
  ): Promise<ForgeRepositoryPage>
  getRepository(repository: ForgeRepositoryRef): Promise<ForgeRepository>
  listTree(
    repository: ForgeRepositoryRef,
    ref: string,
    page?: number,
  ): Promise<readonly ForgeTreeEntry[]>
  getFile(
    repository: ForgeRepositoryRef,
    ref: string,
    path: string,
    sizeLimit: number,
  ): Promise<ForgeFile>
  getBranches(repository: ForgeRepositoryRef): Promise<readonly ForgeBranch[]>
  getTags(repository: ForgeRepositoryRef): Promise<readonly string[]>
  getReleases(repository: ForgeRepositoryRef): Promise<readonly string[]>
  getGovernanceEvidence(repository: ForgeRepositoryRef): Promise<unknown>
  getWorkflowEvidence(repository: ForgeRepositoryRef): Promise<unknown>
}
