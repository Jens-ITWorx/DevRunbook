import type { ActorContext } from '@devrunbook/application'
import { describe, expect, it, vi } from 'vitest'

import type { OperationsServer } from '../../../server/operations'
import {
  handleGetJob,
  handleListAuditEvents,
  handleListJobs,
  handleRetryJob,
  type OperationsHttpDependencies,
} from './operations-http'

const actor: ActorContext = {
  userId: '10000000-0000-4000-8000-000000000001',
  instanceRole: 'user',
  workspaceId: '20000000-0000-4000-8000-000000000001',
  workspaceRole: 'editor',
}
const jobId = '30000000-0000-4000-8000-000000000001'
const now = new Date('2026-07-27T12:00:00.000Z')

function dependencies(): OperationsHttpDependencies & {
  service: OperationsServer
} {
  return {
    publicBaseUrl: 'https://runbook.example.test',
    resolveContext: vi.fn(async () => actor),
    service: {
      listJobs: vi.fn(async () => ({
        items: [
          {
            id: jobId,
            workspaceId: actor.workspaceId,
            type: 'gitea.repository-snapshot',
            state: 'failed' as const,
            progress: {},
            attemptCount: 3,
            maxAttempts: 3,
            errorCode: 'job_retry_exhausted',
            errorDetail: 'Retry limit reached',
            retryable: true,
            createdAt: now,
            updatedAt: now,
          },
        ],
        nextCursor: 'next',
      })),
      getJob: vi.fn(async () => ({
        id: jobId,
        workspaceId: actor.workspaceId,
        type: 'gitea.repository-snapshot',
        state: 'failed' as const,
        progress: {},
        attemptCount: 3,
        maxAttempts: 3,
        errorCode: 'job_retry_exhausted',
        errorDetail: 'Retry limit reached',
        retryable: true,
        createdAt: now,
        updatedAt: now,
      })),
      retryJob: vi.fn(async () => undefined),
      listAuditEvents: vi.fn(async () => ({
        items: [
          {
            id: '40000000-0000-4000-8000-000000000001',
            occurredAt: now,
            actorUserId: actor.userId,
            workspaceId: actor.workspaceId,
            action: 'job.retry_requested',
            resourceType: 'job',
            resourceId: jobId,
            outcome: 'success' as const,
            metadata: { priorErrorCode: 'job_retry_exhausted' },
          },
        ],
        nextCursor: null,
      })),
      systemStatus: vi.fn(async () => ({
        appVersion: '0.1.0',
        schemaMigrationCount: 9,
        databaseBytes: 1,
        artifactBytes: 0,
        artifactDiskTotalBytes: 100,
        artifactDiskAvailableBytes: 80,
        failedJobs: 1,
        lastGiteaSyncAt: null,
        lastObservedBackupAt: null,
      })),
    },
  }
}

describe('operations HTTP', () => {
  it('returns paginated safe jobs and exact detail without payload or lease data', async () => {
    const target = dependencies()
    const list = await handleListJobs(
      new Request(
        'https://runbook.example.test/api/v1/jobs?state=failed&limit=10',
      ),
      target,
    )
    const detail = await handleGetJob(
      new Request(`https://runbook.example.test/api/v1/jobs/${jobId}`),
      jobId,
      target,
    )
    expect(list.status).toBe(200)
    expect(await list.json()).toMatchObject({
      items: [{ id: jobId, retryable: true }],
      nextCursor: 'next',
    })
    expect(JSON.stringify(await detail.json())).not.toContain('leaseOwner')
    expect(target.service.listJobs).toHaveBeenCalledWith(actor, {
      limit: 10,
      state: 'failed',
    })
  })

  it('rejects cross-origin retries and accepts an authorized same-origin retry', async () => {
    const target = dependencies()
    const blocked = await handleRetryJob(
      new Request(`https://runbook.example.test/api/v1/jobs/${jobId}/retry`, {
        method: 'POST',
        headers: { Origin: 'https://attacker.example' },
      }),
      jobId,
      target,
    )
    expect(blocked.status).toBe(403)
    expect(target.service.retryJob).not.toHaveBeenCalled()

    const accepted = await handleRetryJob(
      new Request(`https://runbook.example.test/api/v1/jobs/${jobId}/retry`, {
        method: 'POST',
        headers: { Origin: 'https://runbook.example.test' },
      }),
      jobId,
      target,
    )
    expect(accepted.status).toBe(202)
    expect(target.service.retryJob).toHaveBeenCalledWith(actor, jobId)
  })

  it('serializes authorized append-only audit history', async () => {
    const target = dependencies()
    const response = await handleListAuditEvents(
      new Request(
        `https://runbook.example.test/api/v1/audit-events?action=job.retry_requested&workspaceId=${actor.workspaceId}`,
      ),
      target,
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      items: [{ action: 'job.retry_requested', occurredAt: now.toISOString() }],
    })
    expect(target.service.listAuditEvents).toHaveBeenCalledWith(actor, {
      action: 'job.retry_requested',
      workspaceId: actor.workspaceId,
    })
  })
})
