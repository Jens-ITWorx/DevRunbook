import { randomUUID } from 'node:crypto'

import {
  createGiteaIntegration,
  deleteGiteaIntegration,
  discoverGiteaRepositories,
  getGiteaIntegration,
  importGiteaRepository,
  listGiteaIntegrations,
  refreshGiteaRepositorySnapshot,
  rotateGiteaIntegrationSecret,
  testGiteaIntegration,
  type ActorContext,
  type ForgeCapabilityName as ApplicationCapabilityName,
  type GiteaConnectionPort,
  type GiteaProbeResult,
  type GiteaSafeErrorCode,
  type IntegrationSecretCipher,
  type StoredSecretEnvelope,
} from '@devrunbook/application'
import { parseEnvironment } from '@devrunbook/config'
import {
  DrizzleGiteaIntegrationStore,
  DrizzleWorkspaceAuthorizationLookup,
  PostgresJobStore,
  RepositorySnapshotStore,
} from '@devrunbook/db'
import {
  decryptIntegrationSecret,
  encryptIntegrationSecret,
  GiteaAdapter,
  GiteaClient,
  GiteaRequestError,
  NetworkPolicyError,
  normalizeGiteaBaseUrl,
  type ForgeCapabilityName,
  type ForgeCapabilityState,
  type ForgeSafeErrorCode,
  type GiteaNetworkPolicy,
  type IntegrationKeyRing,
  type SecretEnvelopeV1,
} from '@devrunbook/integrations'

function configuration() {
  return parseEnvironment(process.env)
}

function allowedHosts(value: string): readonly string[] {
  return Object.freeze([
    ...new Set(
      value
        .split(',')
        .map((host) => host.trim())
        .filter(Boolean),
    ),
  ])
}

function networkPolicy(
  allowPrivateHttp: boolean,
  requestTimeoutMs: number,
): GiteaNetworkPolicy {
  const config = configuration()
  return {
    privateNetworkPolicy: config.GITEA_PRIVATE_NETWORK_POLICY,
    allowedHosts: allowedHosts(config.GITEA_ALLOWED_HOSTS),
    allowInsecureHttp: allowPrivateHttp,
    requestTimeoutMs,
    maxResponseBytes: config.MAX_EVIDENCE_BYTES,
    maxRedirects: config.GITEA_MAX_REDIRECTS,
  }
}

function keyRing(): IntegrationKeyRing {
  const config = configuration()
  return {
    activeVersion: config.INTEGRATION_ENCRYPTION_KEY_VERSION,
    keys: Object.freeze({
      ...config.INTEGRATION_ENCRYPTION_OLD_KEYS,
      [config.INTEGRATION_ENCRYPTION_KEY_VERSION]:
        config.INTEGRATION_ENCRYPTION_KEY,
    }),
  }
}

function toEnvelope(value: StoredSecretEnvelope): SecretEnvelopeV1 {
  return {
    algorithm: 'AES-256-GCM',
    envelopeVersion: 1,
    keyVersion: value.keyVersion,
    nonce: Buffer.from(value.nonce).toString('base64'),
    ciphertext: Buffer.from(value.ciphertext).toString('base64'),
    authenticationTag: Buffer.from(value.authTag).toString('base64'),
  }
}

const secretCipher: IntegrationSecretCipher = {
  encrypt(request) {
    const encrypted = encryptIntegrationSecret(
      request.plaintext,
      {
        workspaceId: request.workspaceId,
        integrationId: request.integrationId,
        secretKind: request.secretKind,
      },
      keyRing(),
    )
    return {
      envelopeVersion: encrypted.envelopeVersion,
      keyVersion: encrypted.keyVersion,
      nonce: Buffer.from(encrypted.nonce, 'base64'),
      ciphertext: Buffer.from(encrypted.ciphertext, 'base64'),
      authTag: Buffer.from(encrypted.authenticationTag, 'base64'),
      lastFour: request.plaintext.slice(-4),
    }
  },
  decrypt(request) {
    return decryptIntegrationSecret(
      toEnvelope(request.envelope),
      {
        workspaceId: request.workspaceId,
        integrationId: request.integrationId,
        secretKind: request.secretKind,
      },
      keyRing(),
    )
  },
}

const capabilityName: Readonly<
  Record<ForgeCapabilityName, ApplicationCapabilityName>
> = {
  repositories: 'repository-list',
  'repository-metadata': 'repository-metadata',
  branches: 'branches',
  tags: 'tags',
  releases: 'releases',
  contents: 'contents',
  'branch-protection': 'branch-protection',
  templates: 'templates',
  workflows: 'workflows',
  topics: 'topics',
  languages: 'languages',
  permissions: 'permissions',
}

function safeCode(code: ForgeSafeErrorCode): GiteaSafeErrorCode {
  return code === 'RESPONSE_INVALID' ? 'REMOTE_UNAVAILABLE' : code
}

function capabilityState(value: ForgeCapabilityState) {
  return value.status === 'temporarily-unavailable'
    ? ('temporarily_unavailable' as const)
    : value.status
}

function capabilities(
  source: Readonly<Partial<Record<ForgeCapabilityName, ForgeCapabilityState>>>,
) {
  return Object.fromEntries(
    Object.entries(source).map(([name, state]) => [
      capabilityName[name as ForgeCapabilityName],
      capabilityState(state),
    ]),
  )
}

function failedProbe(baseUrl: string, error: unknown): GiteaProbeResult {
  const code =
    error instanceof GiteaRequestError
      ? safeCode(error.code)
      : error instanceof NetworkPolicyError
        ? ('NETWORK_BLOCKED' as const)
        : ('REMOTE_UNAVAILABLE' as const)
  return {
    normalizedBaseUrl: baseUrl,
    status: 'failed',
    serverVersion: null,
    remoteIdentity: null,
    capabilities: {},
    healthCode: code,
    warnings: [code],
  }
}

const connection: GiteaConnectionPort = {
  async testConnection(request) {
    const policy = networkPolicy(
      request.allowPrivateHttp,
      request.requestTimeoutMs,
    )
    let baseUrl = request.baseUrl
    try {
      baseUrl = normalizeGiteaBaseUrl(request.baseUrl, policy)
      const result = await new GiteaAdapter(
        new GiteaClient({
          baseUrl,
          token: request.token,
          networkPolicy: policy,
        }),
      ).testConnection()
      return {
        normalizedBaseUrl: baseUrl,
        status: 'healthy',
        serverVersion: result.serverVersion,
        remoteIdentity: result.identity,
        capabilities: capabilities(result.capabilities),
        healthCode: null,
        warnings: [],
      }
    } catch (error) {
      return failedProbe(baseUrl, error)
    }
  },
  async listRepositories(request) {
    const policy = networkPolicy(
      request.allowPrivateHttp,
      request.requestTimeoutMs,
    )
    const adapter = new GiteaAdapter(
      new GiteaClient({
        baseUrl: request.baseUrl,
        token: request.token,
        networkPolicy: policy,
        pageSize: request.limit,
      }),
    )
    const page = await adapter.listRepositories(request.cursor)
    return {
      items: page.items.map((repository) => ({
        externalId: repository.id,
        owner: repository.owner,
        name: repository.name,
        defaultBranch: repository.defaultBranch,
        archived: repository.archived,
        private: repository.private,
        permissions: { pull: true, push: false, admin: false },
      })),
      nextCursor: page.nextCursor,
    }
  },
}

function dependencies() {
  return {
    authorization: new DrizzleWorkspaceAuthorizationLookup(),
    store: new DrizzleGiteaIntegrationStore(),
    connection,
    cipher: secretCipher,
    ids: { next: randomUUID },
    jobs: new PostgresJobStore(),
    snapshots: new RepositorySnapshotStore(),
    now: () => new Date(),
  }
}

async function findExternalRepository(
  ports: ReturnType<typeof dependencies>,
  actor: ActorContext,
  integrationId: string,
  externalId: string,
) {
  let cursor: string | null = null
  for (let pageNumber = 0; pageNumber < 20; pageNumber += 1) {
    const page = await discoverGiteaRepositories(ports, {
      ...request(actor),
      integrationId,
      cursor,
      limit: 50,
    })
    const repository = page.items.find(
      (candidate) => candidate.externalId === externalId,
    )
    if (repository) return repository
    if (!page.nextCursor) break
    cursor = page.nextCursor
  }
  return null
}

const request = (actor: ActorContext) => ({
  actor: { userId: actor.userId },
  workspaceId: actor.workspaceId,
})

export function createGiteaIntegrationServer() {
  const ports = dependencies()
  return {
    list: (actor: ActorContext) => listGiteaIntegrations(ports, request(actor)),
    get: (actor: ActorContext, integrationId: string) =>
      getGiteaIntegration(ports, { ...request(actor), integrationId }),
    create: (
      actor: ActorContext,
      input: {
        readonly displayName: string
        readonly baseUrl: string
        readonly token: string
        readonly allowPrivateHttp?: boolean
        readonly requestTimeoutMs?: number
      },
    ) => createGiteaIntegration(ports, { ...request(actor), ...input }),
    test: (actor: ActorContext, integrationId: string) =>
      testGiteaIntegration(ports, { ...request(actor), integrationId }),
    discover: (
      actor: ActorContext,
      integrationId: string,
      query: { readonly cursor: string | null; readonly limit: number },
    ) =>
      discoverGiteaRepositories(ports, {
        ...request(actor),
        integrationId,
        ...query,
      }),
    importRepository: async (
      actor: ActorContext,
      integrationId: string,
      externalId: string,
    ) => {
      const repository = await findExternalRepository(
        ports,
        actor,
        integrationId,
        externalId,
      )
      if (!repository) {
        throw Object.assign(
          new Error('Gitea repository was not found in bounded discovery'),
          { code: 'gitea_repository_not_found' },
        )
      }
      const queued = await importGiteaRepository(ports, {
        ...request(actor),
        integrationId,
        repository,
      })
      return {
        repositoryId: queued.repository.id,
        snapshotId: queued.snapshot.id,
        jobId: queued.job.id,
      }
    },
    refreshRepository: async (
      actor: ActorContext,
      repositoryId: string,
      idempotencyKey: string,
    ) => {
      const queued = await refreshGiteaRepositorySnapshot(ports, {
        ...request(actor),
        repositoryId,
        idempotencyKey,
      })
      return {
        repositoryId: queued.repository.id,
        snapshotId: queued.snapshot.id,
        jobId: queued.job.id,
        created: queued.jobCreated,
      }
    },
    refreshAllRepositories: async (
      actor: ActorContext,
      idempotencyKey: string,
    ) => {
      const integrations = await listGiteaIntegrations(ports, request(actor))
      const repositories = (
        await Promise.all(
          integrations.map((integration) =>
            ports.store.listImportedRepositoriesForIntegration(
              actor.workspaceId,
              integration.id,
            ),
          ),
        )
      ).flat()
      const queued = []
      for (const repository of repositories.slice(0, 500)) {
        queued.push(
          await refreshGiteaRepositorySnapshot(ports, {
            ...request(actor),
            repositoryId: repository.id,
            idempotencyKey,
          }),
        )
      }
      return {
        count: queued.length,
        jobs: queued.map((item) => ({
          repositoryId: item.repository.id,
          jobId: item.job.id,
          created: item.jobCreated,
        })),
      }
    },
    listImportedRepositories: async (
      actor: ActorContext,
      integrationId: string,
    ) => {
      await getGiteaIntegration(ports, { ...request(actor), integrationId })
      return ports.store.listImportedRepositoriesForIntegration(
        actor.workspaceId,
        integrationId,
      )
    },
    rotate: (actor: ActorContext, integrationId: string, token: string) =>
      rotateGiteaIntegrationSecret(ports, {
        ...request(actor),
        integrationId,
        token,
      }),
    delete: (actor: ActorContext, integrationId: string) =>
      deleteGiteaIntegration(ports, { ...request(actor), integrationId }),
  }
}

export type GiteaIntegrationServer = ReturnType<
  typeof createGiteaIntegrationServer
>

let productionServer: GiteaIntegrationServer | undefined

export function getGiteaIntegrationServer(): GiteaIntegrationServer {
  productionServer ??= createGiteaIntegrationServer()
  return productionServer
}
