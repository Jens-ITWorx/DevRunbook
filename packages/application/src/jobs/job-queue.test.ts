import { describe, expect, it, vi } from 'vitest'

import {
  enqueueJob,
  PermanentJobError,
  processNextJob,
  TransientJobError,
  type JobRecord,
  type JobStore,
} from './job-queue'

function job(overrides: Partial<JobRecord> = {}): JobRecord {
  const timestamp = new Date('2026-07-27T12:00:00.000Z')
  return {
    id: '00000000-0000-4000-8000-000000000901',
    workspaceId: '00000000-0000-4000-8000-000000000902',
    type: 'safe-test',
    state: 'running',
    idempotencyKey: 'test-1',
    payload: {},
    progress: {},
    attemptCount: 1,
    maxAttempts: 3,
    leaseOwner: 'worker:lease',
    leaseExpiresAt: new Date(timestamp.getTime() + 60_000),
    availableAt: timestamp,
    startedAt: timestamp,
    finishedAt: null,
    errorCode: null,
    errorDetailRedacted: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  }
}

function store(claimed: JobRecord | null = job()) {
  return {
    enqueue: vi.fn(async (request) => ({
      job: job({
        workspaceId: request.workspaceId,
        type: request.type,
        idempotencyKey: request.idempotencyKey,
        payload: request.payload,
      }),
      created: true,
    })),
    claim: vi.fn(async () => claimed),
    heartbeat: vi.fn(async () => true),
    succeed: vi.fn(async () => true),
    retry: vi.fn(async () => true),
    fail: vi.fn(async () => true),
    findForWorkspace: vi.fn(async () => null),
  } satisfies JobStore
}

describe('job application service', () => {
  it('requires explicit bounded idempotency and retry input', async () => {
    const adapter = store(null)
    await expect(
      enqueueJob(adapter, {
        workspaceId: null,
        type: 'system.health-probe',
        idempotencyKey: '',
        payload: {},
      }),
    ).rejects.toMatchObject({ code: 'job_idempotency_key_invalid' })
    expect(adapter.enqueue).not.toHaveBeenCalled()
  })

  it('completes a registered safe handler under its unique lease', async () => {
    const adapter = store()
    const result = await processNextJob({
      store: adapter,
      handlers: { 'safe-test': async () => ({ phase: 'complete' }) },
      workerId: 'worker-a',
      nextLeaseId: () => 'lease-a',
      leaseDurationMs: 30_000,
    })

    expect(result).toMatchObject({ outcome: 'succeeded' })
    expect(adapter.claim).toHaveBeenCalledWith({
      leaseOwner: 'worker-a:lease-a',
      leaseDurationMs: 30_000,
    })
    expect(adapter.succeed).toHaveBeenCalledWith(job().id, 'worker-a:lease-a', {
      phase: 'complete',
    })
  })

  it('retries only classified transient failures with bounded backoff', async () => {
    const adapter = store()
    const result = await processNextJob({
      store: adapter,
      handlers: {
        'safe-test': async () => {
          throw new TransientJobError('upstream_unavailable', 'Try later')
        },
      },
      workerId: 'worker-a',
      nextLeaseId: () => 'lease-b',
      leaseDurationMs: 30_000,
      now: () => new Date('2026-07-27T12:00:00.000Z'),
      random: () => 0.5,
      retryBaseMs: 2_000,
      retryMaximumMs: 10_000,
    })

    expect(result).toMatchObject({
      outcome: 'retried',
      errorCode: 'upstream_unavailable',
    })
    expect(adapter.retry).toHaveBeenCalledWith(
      job().id,
      'worker-a:lease-b',
      { code: 'upstream_unavailable', detailRedacted: 'Try later' },
      new Date('2026-07-27T12:00:02.000Z'),
    )
  })

  it.each([
    new PermanentJobError('payload_invalid', 'Safe validation detail'),
    new Error('secret-bearing unexpected detail'),
  ])('fails non-transient errors without retrying', async (error) => {
    const adapter = store()
    const result = await processNextJob({
      store: adapter,
      handlers: {
        'safe-test': async () => {
          throw error
        },
      },
      workerId: 'worker-a',
      nextLeaseId: () => 'lease-c',
      leaseDurationMs: 30_000,
    })

    expect(result.outcome).toBe('failed')
    expect(adapter.retry).not.toHaveBeenCalled()
    expect(adapter.fail).toHaveBeenCalledOnce()
    if (!(error instanceof PermanentJobError)) {
      expect(adapter.fail).toHaveBeenCalledWith(
        job().id,
        'worker-a:lease-c',
        expect.not.objectContaining({
          detailRedacted: expect.stringContaining('secret-bearing'),
        }),
      )
    }
  })

  it('marks an unknown job type as a permanent safe failure', async () => {
    const adapter = store(job({ type: 'untrusted.command' }))
    const result = await processNextJob({
      store: adapter,
      handlers: {},
      workerId: 'worker-a',
      nextLeaseId: () => 'lease-d',
      leaseDurationMs: 30_000,
    })

    expect(result).toMatchObject({
      outcome: 'failed',
      errorCode: 'job_type_unsupported',
    })
  })
})
