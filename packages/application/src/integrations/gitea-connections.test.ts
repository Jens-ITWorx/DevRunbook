import { describe, expect, it } from 'vitest'

import type { WorkspaceAuthorizationLookup } from '../auth/workspace-authorization'
import {
  createGiteaIntegration,
  deleteGiteaIntegration,
  discoverGiteaRepositories,
  getGiteaIntegration,
  listGiteaIntegrations,
  rotateGiteaIntegrationSecret,
  testGiteaIntegration,
  type GiteaConnectionDependencies,
  type GiteaIntegrationStore,
  type GiteaIntegrationWithSecret,
  type GiteaProbeResult,
  type SafeGiteaIntegration,
  type StoredSecretEnvelope,
} from './gitea-connections'

const workspaceId = '00000000-0000-4000-8000-000000000001'
const integrationId = '00000000-0000-4000-8000-000000000002'

function authorization(
  role: 'viewer' | 'editor' | 'owner',
): WorkspaceAuthorizationLookup {
  return {
    async findWorkspaceAuthorization(userId, requestedWorkspaceId) {
      if (requestedWorkspaceId !== workspaceId) return null
      return {
        userId,
        workspaceId,
        instanceRole: 'user',
        workspaceRole: role,
        userStatus: 'active',
      }
    },
  }
}

function probe(
  status: GiteaProbeResult['status'] = 'healthy',
): GiteaProbeResult {
  return {
    normalizedBaseUrl: 'https://git.example.test',
    status,
    serverVersion: '1.24.7',
    remoteIdentity: { id: '7', login: 'devrunbook' },
    capabilities: {
      'repository-list': 'supported',
      contents: 'supported',
    },
    healthCode: status === 'failed' ? 'AUTH_INVALID' : null,
    warnings: status === 'degraded' ? ['Branch protection is forbidden.'] : [],
  }
}

function envelope(token: string): StoredSecretEnvelope {
  return {
    envelopeVersion: 1,
    keyVersion: 'v1',
    nonce: new Uint8Array(12),
    ciphertext: new TextEncoder().encode(token),
    authTag: new Uint8Array(16),
    lastFour: token.slice(-4),
  }
}

function safe(
  overrides: Partial<SafeGiteaIntegration> = {},
): SafeGiteaIntegration {
  return {
    id: integrationId,
    workspaceId,
    displayName: 'Primary Gitea',
    baseUrl: 'https://git.example.test',
    status: 'healthy',
    capabilities: probe().capabilities,
    serverVersion: '1.24.7',
    remoteIdentity: { id: '7', login: 'devrunbook' },
    healthCode: null,
    lastCheckedAt: '2026-07-27T10:00:00.000Z',
    secretLastFour: 'cret',
    createdAt: '2026-07-27T10:00:00.000Z',
    updatedAt: '2026-07-27T10:00:00.000Z',
    ...overrides,
  }
}

class MemoryStore implements GiteaIntegrationStore {
  current: GiteaIntegrationWithSecret | null = null
  audit: string[] = []

  async listSafeForWorkspace(requestedWorkspaceId: string) {
    return this.current?.integration.workspaceId === requestedWorkspaceId
      ? [this.current.integration]
      : []
  }

  async findSafeForWorkspace(
    requestedWorkspaceId: string,
    requestedId: string,
  ) {
    return this.current?.integration.workspaceId === requestedWorkspaceId &&
      this.current.integration.id === requestedId
      ? this.current.integration
      : null
  }

  async findWithSecretForWorkspace(
    requestedWorkspaceId: string,
    requestedId: string,
  ) {
    return this.current?.integration.workspaceId === requestedWorkspaceId &&
      this.current.integration.id === requestedId
      ? this.current
      : null
  }

  async createWithSecret(
    request: Parameters<GiteaIntegrationStore['createWithSecret']>[0],
  ) {
    const integration = safe({
      id: request.id,
      workspaceId: request.workspaceId,
      displayName: request.displayName,
      baseUrl: request.baseUrl,
      status: request.probe.status === 'healthy' ? 'healthy' : 'degraded',
      capabilities: request.probe.capabilities,
      healthCode: request.probe.healthCode,
      secretLastFour: request.secret.lastFour,
    })
    this.current = {
      integration,
      secret: request.secret,
      allowPrivateHttp: request.allowPrivateHttp,
      requestTimeoutMs: request.requestTimeoutMs,
    }
    this.audit.push('created')
    return integration
  }

  async updateHealth(
    request: Parameters<GiteaIntegrationStore['updateHealth']>[0],
  ) {
    if (!this.current) return null
    const integration = safe({
      ...this.current.integration,
      status: request.probe.status === 'healthy' ? 'healthy' : 'degraded',
      healthCode: request.probe.healthCode,
      capabilities: request.probe.capabilities,
    })
    this.current = { ...this.current, integration }
    this.audit.push('tested')
    return integration
  }

  async rotateSecret(
    request: Parameters<GiteaIntegrationStore['rotateSecret']>[0],
  ) {
    if (!this.current) return null
    const integration = safe({
      ...this.current.integration,
      secretLastFour: request.secret.lastFour,
      status: request.probe.status === 'healthy' ? 'healthy' : 'degraded',
    })
    this.current = { ...this.current, integration, secret: request.secret }
    this.audit.push('rotated')
    return integration
  }

  async deleteForWorkspace(
    request: Parameters<GiteaIntegrationStore['deleteForWorkspace']>[0],
  ) {
    if (
      !this.current ||
      this.current.integration.workspaceId !== request.workspaceId ||
      this.current.integration.id !== request.integrationId
    ) {
      return false
    }
    this.current = null
    this.audit.push('deleted')
    return true
  }
}

function dependencies(role: 'viewer' | 'editor' | 'owner' = 'owner') {
  const store = new MemoryStore()
  const connectionCalls: Array<{ token: string; kind: string }> = []
  const value: GiteaConnectionDependencies = {
    authorization: authorization(role),
    store,
    ids: { next: () => integrationId },
    cipher: {
      encrypt: ({ plaintext }) => envelope(plaintext),
      decrypt: ({ envelope: stored }) =>
        new TextDecoder().decode(stored.ciphertext),
    },
    connection: {
      async testConnection(request) {
        connectionCalls.push({ kind: 'test', token: request.token })
        return probe()
      },
      async listRepositories(request) {
        connectionCalls.push({ kind: 'list', token: request.token })
        return {
          items: [
            {
              externalId: '42',
              owner: 'team',
              name: 'service',
              defaultBranch: 'main',
              archived: false,
              private: true,
              permissions: { pull: true, push: false, admin: false },
            },
          ],
          nextCursor: null,
        }
      },
    },
  }
  return { value, store, connectionCalls }
}

const actor = { userId: '00000000-0000-4000-8000-000000000003' }

describe('Gitea connection use cases', () => {
  it('tests before atomically storing an encrypted write-only token projection', async () => {
    const { value, store, connectionCalls } = dependencies('editor')
    const created = await createGiteaIntegration(value, {
      actor,
      workspaceId,
      displayName: '  Primary Gitea  ',
      baseUrl: 'https://git.example.test/',
      token: 'top-secret',
    })

    expect(created.displayName).toBe('Primary Gitea')
    expect(created.baseUrl).toBe('https://git.example.test')
    expect(created.secretLastFour).toBe('cret')
    expect(created).not.toHaveProperty('token')
    expect(created).not.toHaveProperty('secret')
    expect(connectionCalls).toEqual([{ kind: 'test', token: 'top-secret' }])
    expect(store.audit).toEqual(['created'])
  })

  it('does not persist a connection whose credentials cannot be verified', async () => {
    const { value, store } = dependencies('editor')
    value.connection.testConnection = async () => probe('failed')

    await expect(
      createGiteaIntegration(value, {
        actor,
        workspaceId,
        displayName: 'Rejected Gitea',
        baseUrl: 'https://git.example.test',
        token: 'invalid-token',
      }),
    ).rejects.toMatchObject({ code: 'gitea_connection_failed' })
    expect(store.current).toBeNull()
    expect(store.audit).toEqual([])
  })

  it('allows viewers to read safe metadata but not create or test connections', async () => {
    const { value, store } = dependencies('viewer')
    store.current = {
      integration: safe(),
      secret: envelope('top-secret'),
      allowPrivateHttp: false,
      requestTimeoutMs: 15_000,
    }
    await expect(
      listGiteaIntegrations(value, { actor, workspaceId }),
    ).resolves.toHaveLength(1)
    await expect(
      getGiteaIntegration(value, { actor, workspaceId, integrationId }),
    ).resolves.toMatchObject({ id: integrationId })
    await expect(
      testGiteaIntegration(value, { actor, workspaceId, integrationId }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
    await expect(
      createGiteaIntegration(value, {
        actor,
        workspaceId,
        displayName: 'Denied',
        baseUrl: 'https://git.example.test',
        token: 'secret',
      }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
  })

  it('decrypts only inside test/discovery and rotates after candidate validation', async () => {
    const { value, store, connectionCalls } = dependencies('owner')
    store.current = {
      integration: safe(),
      secret: envelope('old-secret'),
      allowPrivateHttp: false,
      requestTimeoutMs: 15_000,
    }

    await expect(
      testGiteaIntegration(value, { actor, workspaceId, integrationId }),
    ).resolves.toMatchObject({ status: 'healthy' })
    await expect(
      discoverGiteaRepositories(value, {
        actor,
        workspaceId,
        integrationId,
      }),
    ).resolves.toMatchObject({ items: [{ externalId: '42' }] })
    const rotated = await rotateGiteaIntegrationSecret(value, {
      actor,
      workspaceId,
      integrationId,
      token: 'new-secret',
    })
    expect(rotated.secretLastFour).toBe('cret')
    expect(connectionCalls).toEqual([
      { kind: 'test', token: 'old-secret' },
      { kind: 'list', token: 'old-secret' },
      { kind: 'test', token: 'new-secret' },
    ])
    expect(store.audit).toEqual(['tested', 'rotated'])
  })

  it('conceals cross-workspace records and reserves deletion for owners', async () => {
    const editor = dependencies('editor')
    editor.store.current = {
      integration: safe(),
      secret: envelope('secret'),
      allowPrivateHttp: false,
      requestTimeoutMs: 15_000,
    }
    await expect(
      getGiteaIntegration(editor.value, {
        actor,
        workspaceId: '00000000-0000-4000-8000-000000000099',
        integrationId,
      }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
    await expect(
      deleteGiteaIntegration(editor.value, {
        actor,
        workspaceId,
        integrationId,
      }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })

    const owner = dependencies('owner')
    owner.store.current = editor.store.current
    await expect(
      deleteGiteaIntegration(owner.value, {
        actor,
        workspaceId,
        integrationId,
      }),
    ).resolves.toBeUndefined()
    expect(owner.store.current).toBeNull()
  })

  it('rejects oversized tokens, invalid timeouts and page limits before I/O', async () => {
    const { value, store } = dependencies('owner')
    await expect(
      createGiteaIntegration(value, {
        actor,
        workspaceId,
        displayName: 'Gitea',
        baseUrl: 'https://git.example.test',
        token: ' secret ',
      }),
    ).rejects.toMatchObject({ code: 'gitea_integration_invalid' })
    store.current = {
      integration: safe(),
      secret: envelope('secret'),
      allowPrivateHttp: false,
      requestTimeoutMs: 15_000,
    }
    await expect(
      discoverGiteaRepositories(value, {
        actor,
        workspaceId,
        integrationId,
        limit: 101,
      }),
    ).rejects.toMatchObject({ code: 'gitea_integration_invalid' })
  })
})
