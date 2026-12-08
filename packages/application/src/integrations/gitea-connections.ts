import { DomainError } from '@devrunbook/domain'

import {
  authorizeWorkspaceAction,
  type AuthenticatedActor,
  type WorkspaceAuthorizationLookup,
} from '../auth/workspace-authorization'

export const forgeCapabilityNames = [
  'repository-list',
  'repository-metadata',
  'branches',
  'tags',
  'releases',
  'contents',
  'branch-protection',
  'templates',
  'workflows',
  'topics',
  'languages',
  'permissions',
] as const

export type ForgeCapabilityName = (typeof forgeCapabilityNames)[number]
export type ForgeCapabilityState =
  'supported' | 'unsupported' | 'forbidden' | 'temporarily_unavailable'

export type GiteaSafeErrorCode =
  | 'AUTH_INVALID'
  | 'PERMISSION_MISSING'
  | 'CAPABILITY_UNSUPPORTED'
  | 'RATE_LIMITED'
  | 'NETWORK_BLOCKED'
  | 'TLS_ERROR'
  | 'REMOTE_UNAVAILABLE'
  | 'CONTENT_TOO_LARGE'

export interface GiteaRemoteIdentity {
  readonly id: string
  readonly login: string
}

export interface SafeGiteaIntegration {
  readonly id: string
  readonly workspaceId: string
  readonly displayName: string
  readonly baseUrl: string
  readonly status: 'configured' | 'healthy' | 'degraded' | 'disabled'
  readonly capabilities: Readonly<
    Partial<Record<ForgeCapabilityName, ForgeCapabilityState>>
  >
  readonly serverVersion: string | null
  readonly remoteIdentity: GiteaRemoteIdentity | null
  readonly healthCode: GiteaSafeErrorCode | null
  readonly lastCheckedAt: string | null
  readonly secretLastFour: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

export interface GiteaProbeResult {
  readonly normalizedBaseUrl: string
  readonly status: 'healthy' | 'degraded' | 'failed'
  readonly serverVersion: string | null
  readonly remoteIdentity: GiteaRemoteIdentity | null
  readonly capabilities: Readonly<
    Partial<Record<ForgeCapabilityName, ForgeCapabilityState>>
  >
  readonly healthCode: GiteaSafeErrorCode | null
  readonly warnings: readonly string[]
}

export interface ExternalGiteaRepository {
  readonly externalId: string
  readonly owner: string
  readonly name: string
  readonly defaultBranch: string | null
  readonly archived: boolean
  readonly private: boolean
  readonly permissions: Readonly<{
    pull: boolean
    push: boolean
    admin: boolean
  }>
}

export interface ExternalGiteaRepositoryPage {
  readonly items: readonly ExternalGiteaRepository[]
  readonly nextCursor: string | null
}

export interface StoredSecretEnvelope {
  readonly envelopeVersion: number
  readonly keyVersion: string
  readonly nonce: Uint8Array
  readonly ciphertext: Uint8Array
  readonly authTag: Uint8Array
  readonly lastFour: string
}

export interface IntegrationSecretCipher {
  encrypt(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly secretKind: 'access-token'
    readonly plaintext: string
  }): StoredSecretEnvelope
  decrypt(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly secretKind: 'access-token'
    readonly envelope: StoredSecretEnvelope
  }): string
}

export interface GiteaConnectionPort {
  testConnection(request: {
    readonly baseUrl: string
    readonly token: string
    readonly allowPrivateHttp: boolean
    readonly requestTimeoutMs: number
  }): Promise<GiteaProbeResult>
  listRepositories(request: {
    readonly baseUrl: string
    readonly token: string
    readonly allowPrivateHttp: boolean
    readonly requestTimeoutMs: number
    readonly cursor: string | null
    readonly limit: number
  }): Promise<ExternalGiteaRepositoryPage>
}

export interface CreateStoredGiteaIntegrationRequest {
  readonly id: string
  readonly workspaceId: string
  readonly createdBy: string
  readonly displayName: string
  readonly baseUrl: string
  readonly allowPrivateHttp: boolean
  readonly requestTimeoutMs: number
  readonly secret: StoredSecretEnvelope
  readonly probe: GiteaProbeResult
}

export interface GiteaIntegrationWithSecret {
  readonly integration: SafeGiteaIntegration
  readonly secret: StoredSecretEnvelope
  readonly allowPrivateHttp: boolean
  readonly requestTimeoutMs: number
}

export interface GiteaIntegrationStore {
  listSafeForWorkspace(
    workspaceId: string,
  ): Promise<readonly SafeGiteaIntegration[]>
  findSafeForWorkspace(
    workspaceId: string,
    integrationId: string,
  ): Promise<SafeGiteaIntegration | null>
  findWithSecretForWorkspace(
    workspaceId: string,
    integrationId: string,
  ): Promise<GiteaIntegrationWithSecret | null>
  createWithSecret(
    request: CreateStoredGiteaIntegrationRequest,
  ): Promise<SafeGiteaIntegration>
  updateHealth(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly actorId: string
    readonly probe: GiteaProbeResult
  }): Promise<SafeGiteaIntegration | null>
  rotateSecret(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly actorId: string
    readonly secret: StoredSecretEnvelope
    readonly probe: GiteaProbeResult
  }): Promise<SafeGiteaIntegration | null>
  deleteForWorkspace(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly actorId: string
  }): Promise<boolean>
}

export interface GiteaConnectionDependencies {
  readonly authorization: WorkspaceAuthorizationLookup
  readonly store: GiteaIntegrationStore
  readonly connection: GiteaConnectionPort
  readonly cipher: IntegrationSecretCipher
  readonly ids: { next(): string }
}

export interface GiteaActorRequest {
  readonly actor: AuthenticatedActor | null
  readonly workspaceId: string
}

function invalidInput(path: string, message: string): never {
  throw new DomainError(
    'gitea_integration_invalid',
    'Gitea connection is invalid',
    {
      issues: [{ path, code: 'invalid', message, remediation: message }],
    },
  )
}

function integrationNotFound(): never {
  throw new DomainError(
    'gitea_integration_not_found',
    'Gitea integration not found',
  )
}

function displayName(value: string): string {
  const normalized = value.trim()
  if (normalized.length === 0 || normalized.length > 120) {
    invalidInput(
      '/displayName',
      'Use a display name containing 1 to 120 characters.',
    )
  }
  return normalized
}

function accessToken(value: string): string {
  if (value.length < 4 || value.length > 4096 || value.trim() !== value) {
    invalidInput(
      '/token',
      'Use a token containing 4 to 4096 characters without surrounding whitespace.',
    )
  }
  return value
}

function timeout(value: number | undefined): number {
  const resolved = value ?? 15_000
  if (!Number.isInteger(resolved) || resolved < 1_000 || resolved > 60_000) {
    invalidInput(
      '/requestTimeoutMs',
      'Use a request timeout from 1000 through 60000 milliseconds.',
    )
  }
  return resolved
}

function pageLimit(value: number | undefined): number {
  const resolved = value ?? 50
  if (!Number.isInteger(resolved) || resolved < 1 || resolved > 100) {
    invalidInput('/limit', 'Use a repository page limit from 1 through 100.')
  }
  return resolved
}

async function authorize(
  dependencies: GiteaConnectionDependencies,
  request: GiteaActorRequest,
  action: 'read' | 'write' | 'destructive',
): Promise<string> {
  const actor = await authorizeWorkspaceAction(dependencies.authorization, {
    actor: request.actor,
    workspaceId: request.workspaceId,
    action,
  })
  return actor.userId
}

function persistedStatus(result: GiteaProbeResult): 'healthy' | 'degraded' {
  return result.status === 'healthy' ? 'healthy' : 'degraded'
}

export async function listGiteaIntegrations(
  dependencies: GiteaConnectionDependencies,
  request: GiteaActorRequest,
): Promise<readonly SafeGiteaIntegration[]> {
  await authorize(dependencies, request, 'read')
  return dependencies.store.listSafeForWorkspace(request.workspaceId)
}

export async function getGiteaIntegration(
  dependencies: GiteaConnectionDependencies,
  request: GiteaActorRequest & { readonly integrationId: string },
): Promise<SafeGiteaIntegration> {
  await authorize(dependencies, request, 'read')
  return (
    (await dependencies.store.findSafeForWorkspace(
      request.workspaceId,
      request.integrationId,
    )) ?? integrationNotFound()
  )
}

export async function createGiteaIntegration(
  dependencies: GiteaConnectionDependencies,
  request: GiteaActorRequest & {
    readonly displayName: string
    readonly baseUrl: string
    readonly token: string
    readonly allowPrivateHttp?: boolean
    readonly requestTimeoutMs?: number
  },
): Promise<SafeGiteaIntegration> {
  const createdBy = await authorize(dependencies, request, 'write')
  const name = displayName(request.displayName)
  const token = accessToken(request.token)
  const requestTimeoutMs = timeout(request.requestTimeoutMs)
  const allowPrivateHttp = request.allowPrivateHttp ?? false
  const probe = await dependencies.connection.testConnection({
    baseUrl: request.baseUrl,
    token,
    allowPrivateHttp,
    requestTimeoutMs,
  })
  if (probe.status === 'failed') {
    throw new DomainError(
      'gitea_connection_failed',
      'The Gitea connection could not be verified',
      { code: probe.healthCode },
    )
  }
  const id = dependencies.ids.next()
  const secret = dependencies.cipher.encrypt({
    workspaceId: request.workspaceId,
    integrationId: id,
    secretKind: 'access-token',
    plaintext: token,
  })
  return dependencies.store.createWithSecret({
    id,
    workspaceId: request.workspaceId,
    createdBy,
    displayName: name,
    baseUrl: probe.normalizedBaseUrl,
    allowPrivateHttp,
    requestTimeoutMs,
    secret,
    probe: { ...probe, status: persistedStatus(probe) },
  })
}

async function loadSecret(
  dependencies: GiteaConnectionDependencies,
  request: GiteaActorRequest & { readonly integrationId: string },
): Promise<GiteaIntegrationWithSecret & { readonly token: string }> {
  const stored = await dependencies.store.findWithSecretForWorkspace(
    request.workspaceId,
    request.integrationId,
  )
  if (!stored) integrationNotFound()
  return {
    ...stored,
    token: dependencies.cipher.decrypt({
      workspaceId: request.workspaceId,
      integrationId: request.integrationId,
      secretKind: 'access-token',
      envelope: stored.secret,
    }),
  }
}

export async function testGiteaIntegration(
  dependencies: GiteaConnectionDependencies,
  request: GiteaActorRequest & { readonly integrationId: string },
): Promise<GiteaProbeResult> {
  const actorId = await authorize(dependencies, request, 'write')
  const stored = await loadSecret(dependencies, request)
  const probe = await dependencies.connection.testConnection({
    baseUrl: stored.integration.baseUrl,
    token: stored.token,
    allowPrivateHttp: stored.allowPrivateHttp,
    requestTimeoutMs: stored.requestTimeoutMs,
  })
  const updated = await dependencies.store.updateHealth({
    workspaceId: request.workspaceId,
    integrationId: request.integrationId,
    actorId,
    probe,
  })
  if (!updated) integrationNotFound()
  return probe
}

export async function discoverGiteaRepositories(
  dependencies: GiteaConnectionDependencies,
  request: GiteaActorRequest & {
    readonly integrationId: string
    readonly cursor?: string | null
    readonly limit?: number
  },
): Promise<ExternalGiteaRepositoryPage> {
  await authorize(dependencies, request, 'read')
  const stored = await loadSecret(dependencies, request)
  if (stored.integration.status === 'disabled') {
    throw new DomainError(
      'gitea_integration_disabled',
      'The Gitea integration is disabled',
    )
  }
  return dependencies.connection.listRepositories({
    baseUrl: stored.integration.baseUrl,
    token: stored.token,
    allowPrivateHttp: stored.allowPrivateHttp,
    requestTimeoutMs: stored.requestTimeoutMs,
    cursor: request.cursor ?? null,
    limit: pageLimit(request.limit),
  })
}

export async function rotateGiteaIntegrationSecret(
  dependencies: GiteaConnectionDependencies,
  request: GiteaActorRequest & {
    readonly integrationId: string
    readonly token: string
  },
): Promise<SafeGiteaIntegration> {
  const actorId = await authorize(dependencies, request, 'write')
  const stored = await dependencies.store.findWithSecretForWorkspace(
    request.workspaceId,
    request.integrationId,
  )
  if (!stored) integrationNotFound()
  const token = accessToken(request.token)
  const probe = await dependencies.connection.testConnection({
    baseUrl: stored.integration.baseUrl,
    token,
    allowPrivateHttp: stored.allowPrivateHttp,
    requestTimeoutMs: stored.requestTimeoutMs,
  })
  const secret = dependencies.cipher.encrypt({
    workspaceId: request.workspaceId,
    integrationId: request.integrationId,
    secretKind: 'access-token',
    plaintext: token,
  })
  return (
    (await dependencies.store.rotateSecret({
      workspaceId: request.workspaceId,
      integrationId: request.integrationId,
      actorId,
      secret,
      probe,
    })) ?? integrationNotFound()
  )
}

export async function deleteGiteaIntegration(
  dependencies: GiteaConnectionDependencies,
  request: GiteaActorRequest & { readonly integrationId: string },
): Promise<void> {
  const actorId = await authorize(dependencies, request, 'destructive')
  const deleted = await dependencies.store.deleteForWorkspace({
    workspaceId: request.workspaceId,
    integrationId: request.integrationId,
    actorId,
  })
  if (!deleted) integrationNotFound()
}
