import {
  PermanentJobError,
  type JobHandlers,
  type JobJsonValue,
} from '@devrunbook/application'
import {
  createRepositorySnapshotJobHandler,
  type RepositorySnapshotDependencies,
} from './repository-snapshot'

function validateHealthProbePayload(payload: JobJsonValue): void {
  if (
    payload === null ||
    Array.isArray(payload) ||
    typeof payload !== 'object'
  ) {
    throw new PermanentJobError(
      'health_probe_payload_invalid',
      'Health probe payload must be a JSON object',
    )
  }
  const objectPayload = payload as { readonly [key: string]: JobJsonValue }
  const keys = Object.keys(objectPayload)
  if (keys.some((key) => key !== 'requestedBy')) {
    throw new PermanentJobError(
      'health_probe_payload_invalid',
      'Health probe payload contains unsupported fields',
    )
  }
  const requestedBy = objectPayload.requestedBy
  if (
    requestedBy !== undefined &&
    (typeof requestedBy !== 'string' || requestedBy.length > 100)
  ) {
    throw new PermanentJobError(
      'health_probe_payload_invalid',
      'Health probe requestedBy must be a string of at most 100 characters',
    )
  }
}

/**
 * The baseline probe proves durable worker dispatch without evaluating payload
 * text or invoking a shell. Product job handlers are added explicitly here.
 */
export function createJobHandlers(
  now: () => Date = () => new Date(),
  repositorySnapshot?: RepositorySnapshotDependencies,
): JobHandlers {
  const handlers: JobHandlers = {
    'system.health-probe': async (job) => {
      validateHealthProbePayload(job.payload)
      return {
        status: 'ok',
        checkedAt: now().toISOString(),
        workerProtocol: 1,
      }
    },
    ...(repositorySnapshot
      ? {
          'gitea.repository-snapshot':
            createRepositorySnapshotJobHandler(repositorySnapshot),
        }
      : {}),
  }
  return Object.freeze(handlers)
}
