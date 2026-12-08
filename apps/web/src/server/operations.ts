import {
  getOperationsJob,
  listOperationsAuditEvents,
  listOperationsJobs,
  operationsActor,
  retryOperationsJob,
  type JobState,
  type OperationsActor,
} from '@devrunbook/application'
import {
  PostgresOperationsStore,
  PostgresSystemStatusStore,
} from '@devrunbook/db'
import { statfs } from 'node:fs/promises'

export function getOperationsServer() {
  const store = new PostgresOperationsStore()
  const statusStore = new PostgresSystemStatusStore()
  return {
    listJobs(
      actor: OperationsActor,
      request: { cursor?: string; limit?: number; state?: JobState } = {},
    ) {
      return listOperationsJobs(store, operationsActor(actor), request)
    },
    getJob(actor: OperationsActor, jobId: string) {
      return getOperationsJob(store, operationsActor(actor), jobId)
    },
    retryJob(actor: OperationsActor, jobId: string) {
      return retryOperationsJob(store, operationsActor(actor), jobId)
    },
    listAuditEvents(
      actor: OperationsActor,
      request: {
        cursor?: string
        limit?: number
        action?: string
        workspaceId?: string
      } = {},
    ) {
      return listOperationsAuditEvents(store, operationsActor(actor), request)
    },
    async systemStatus(actor: OperationsActor) {
      const scope =
        actor.instanceRole === 'instance_owner' ||
        actor.instanceRole === 'instance_admin'
          ? null
          : actor.workspaceId
      const [status, artifactFilesystem] = await Promise.all([
        statusStore.read(scope),
        statfs(process.env.ARTIFACT_ROOT ?? '/artifacts', { bigint: true }),
      ])
      const totalBytes = artifactFilesystem.blocks * artifactFilesystem.bsize
      const availableBytes =
        artifactFilesystem.bavail * artifactFilesystem.bsize
      return {
        ...status,
        appVersion: process.env.DEVRUNBOOK_VERSION ?? '0.1.0',
        artifactDiskTotalBytes: Number(totalBytes),
        artifactDiskAvailableBytes: Number(availableBytes),
      }
    },
  }
}

export type OperationsServer = ReturnType<typeof getOperationsServer>
