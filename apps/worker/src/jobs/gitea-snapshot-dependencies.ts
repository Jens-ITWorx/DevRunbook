import type { parseEnvironment } from '@devrunbook/config'
import {
  DrizzleGiteaIntegrationStore,
  RepositorySnapshotStore,
} from '@devrunbook/db'
import {
  decryptIntegrationSecret,
  GiteaAdapter,
  GiteaClient,
  type GiteaNetworkPolicy,
  type IntegrationKeyRing,
  type SecretEnvelopeV1,
} from '@devrunbook/integrations'

import type { RepositorySnapshotDependencies } from './repository-snapshot'

type Configuration = ReturnType<typeof parseEnvironment>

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

function keyRing(config: Configuration): IntegrationKeyRing {
  return {
    activeVersion: config.INTEGRATION_ENCRYPTION_KEY_VERSION,
    keys: Object.freeze({
      ...config.INTEGRATION_ENCRYPTION_OLD_KEYS,
      [config.INTEGRATION_ENCRYPTION_KEY_VERSION]:
        config.INTEGRATION_ENCRYPTION_KEY,
    }),
  }
}

function envelope(value: {
  readonly keyVersion: string
  readonly nonce: Uint8Array
  readonly ciphertext: Uint8Array
  readonly authTag: Uint8Array
}): SecretEnvelopeV1 {
  return {
    algorithm: 'AES-256-GCM',
    envelopeVersion: 1,
    keyVersion: value.keyVersion,
    nonce: Buffer.from(value.nonce).toString('base64'),
    ciphertext: Buffer.from(value.ciphertext).toString('base64'),
    authenticationTag: Buffer.from(value.authTag).toString('base64'),
  }
}

export function createGiteaSnapshotDependencies(
  config: Configuration,
): RepositorySnapshotDependencies {
  const integrations = new DrizzleGiteaIntegrationStore()
  const persistence = new RepositorySnapshotStore()
  return {
    persistence,
    async createReader({ workspaceId, integrationId }) {
      const stored = await integrations.findWithSecretForWorkspace(
        workspaceId,
        integrationId,
      )
      if (!stored || stored.integration.status === 'disabled') {
        throw new Error('Gitea snapshot integration is unavailable')
      }
      const token = decryptIntegrationSecret(
        envelope(stored.secret),
        {
          workspaceId,
          integrationId,
          secretKind: 'access-token',
        },
        keyRing(config),
      )
      const policy: GiteaNetworkPolicy = {
        privateNetworkPolicy: config.GITEA_PRIVATE_NETWORK_POLICY,
        allowedHosts: allowedHosts(config.GITEA_ALLOWED_HOSTS),
        allowInsecureHttp: stored.allowPrivateHttp,
        requestTimeoutMs: stored.requestTimeoutMs,
        maxResponseBytes: config.MAX_EVIDENCE_BYTES,
        maxRedirects: config.GITEA_MAX_REDIRECTS,
      }
      return new GiteaAdapter(
        new GiteaClient({
          baseUrl: stored.integration.baseUrl,
          token,
          networkPolicy: policy,
        }),
      )
    },
  }
}
