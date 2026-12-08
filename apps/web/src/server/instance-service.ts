import { completeFirstRun } from '@devrunbook/application'
import {
  assertJsonValue,
  canonicalJson,
  loadBuiltInPlaybookRecords,
  sha256,
} from '@devrunbook/content'
import {
  DrizzleFirstRunStore,
  getPersistedInstanceStatus,
} from '@devrunbook/db'

import { hashDevRunbookPassword } from '@/auth/password-hash'

export interface CompleteInstanceSetupRequest {
  readonly instanceName: string
  readonly publicBaseUrl: string
  readonly owner: {
    readonly email: string
    readonly displayName: string
    readonly password: string
  }
  readonly configuration: Record<string, unknown>
}

export async function completeInstanceSetup(
  request: CompleteInstanceSetupRequest,
) {
  const records = await loadBuiltInPlaybookRecords()
  const configuration = {
    ...request.configuration,
    instanceName: request.instanceName,
    publicBaseUrl: request.publicBaseUrl,
  }
  assertJsonValue(configuration, 'configuration')
  return completeFirstRun(new DrizzleFirstRunStore(records), {
    instanceName: request.instanceName,
    publicBaseUrl: request.publicBaseUrl,
    owner: {
      email: request.owner.email.trim().toLowerCase(),
      displayName: request.owner.displayName,
      passwordHash: await hashDevRunbookPassword(request.owner.password),
    },
    configuration,
    configurationDigest: sha256(canonicalJson(configuration)),
  })
}

export function readInstanceStatus(maintenanceMode: boolean) {
  return getPersistedInstanceStatus(maintenanceMode)
}
