import { eq } from 'drizzle-orm'

import { getDatabase } from '../index'
import { instanceSettings } from '../schema'

export type InstanceState =
  'uninitialized' | 'ready' | 'maintenance' | 'recovery_required'

export interface PersistedInstanceStatus {
  state: InstanceState
  setupRequired: boolean
  schemaVersion: string
}

export async function getPersistedInstanceStatus(
  maintenanceMode = false,
  database: ReturnType<typeof getDatabase> = getDatabase(),
): Promise<PersistedInstanceStatus> {
  const [settings] = await database
    .select({ setupCompletedAt: instanceSettings.setupCompletedAt })
    .from(instanceSettings)
    .where(eq(instanceSettings.singleton, true))
    .limit(1)

  if (!settings) {
    return {
      state: 'recovery_required',
      setupRequired: true,
      schemaVersion: '0001',
    }
  }
  if (!settings.setupCompletedAt) {
    return {
      state: 'uninitialized',
      setupRequired: true,
      schemaVersion: '0001',
    }
  }
  return {
    state: maintenanceMode ? 'maintenance' : 'ready',
    setupRequired: false,
    schemaVersion: '0001',
  }
}
