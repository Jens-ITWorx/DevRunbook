import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { pathToFileURL } from 'node:url'

import { parseEnvironment } from '@devrunbook/config'
import {
  closeDatabase,
  PostgresJobStore,
  RepositoryRefreshScheduler,
} from '@devrunbook/db'
import { createLogger } from '@devrunbook/observability'

import { synchronizeBuiltInCatalog } from './built-in-catalog'
import { createJobHandlers } from './jobs/handlers'
import { createGiteaSnapshotDependencies } from './jobs/gitea-snapshot-dependencies'
import { runWorkerLoop } from './jobs/worker-loop'

export async function main(
  environment: Record<string, string | undefined> = process.env,
): Promise<void> {
  const config = parseEnvironment(environment)
  const logger = createLogger(config.LOG_LEVEL)
  const controller = new AbortController()
  const workerId = `${hostname()}:${process.pid}:${randomUUID()}`

  const shutdown = () => controller.abort()
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  try {
    await synchronizeBuiltInCatalog({
      logger,
      contentRoot: config.CONTENT_ROOT,
    })
    logger.info(
      {
        pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
        leaseSeconds: config.JOB_LEASE_SECONDS,
        repositoryRefreshScheduleMs: config.REPOSITORY_REFRESH_SCHEDULE_MS,
        repositoryStaleAfterHours: config.REPOSITORY_STALE_AFTER_HOURS,
      },
      'worker started',
    )
    const repositoryRefreshScheduler = new RepositoryRefreshScheduler()
    await runWorkerLoop({
      store: new PostgresJobStore(),
      handlers: createJobHandlers(
        () => new Date(),
        createGiteaSnapshotDependencies(config),
      ),
      workerId,
      nextLeaseId: randomUUID,
      leaseDurationMs: config.JOB_LEASE_SECONDS * 1_000,
      pollIntervalMs: config.WORKER_POLL_INTERVAL_MS,
      signal: controller.signal,
      scheduleIntervalMs: config.REPOSITORY_REFRESH_SCHEDULE_MS,
      schedule: async () => {
        const result = await repositoryRefreshScheduler.plan({
          staleAfterHours: config.REPOSITORY_STALE_AFTER_HOURS,
        })
        if (result.queued > 0)
          logger.info(result, 'repository refreshes planned')
      },
      onScheduleError: (error) => {
        logger.error(
          { errorType: error instanceof Error ? error.name : 'unknown' },
          'repository refresh planning failed',
        )
      },
      onResult: (result) => {
        if (result.outcome !== 'idle') {
          logger.info(
            {
              outcome: result.outcome,
              jobId: result.jobId,
              jobType: result.jobType,
              errorCode: result.errorCode,
            },
            'worker job processed',
          )
        }
      },
      onPollError: (error) => {
        logger.error(
          { errorType: error instanceof Error ? error.name : 'unknown' },
          'worker poll failed',
        )
      },
    })
  } finally {
    process.removeListener('SIGINT', shutdown)
    process.removeListener('SIGTERM', shutdown)
    await closeDatabase()
    logger.info('worker stopped')
  }
}

const entryPoint = process.argv[1]
if (entryPoint && import.meta.url === pathToFileURL(entryPoint).href) {
  await main()
}
