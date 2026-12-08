import { enqueueJob } from '@devrunbook/application'
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import { PostgresJobStore } from './postgres-job-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

describe.skipIf(!databaseIntegration)('PostgresJobStore integration', () => {
  const workspaceA = randomUUID()
  const workspaceB = randomUUID()
  let store: PostgresJobStore

  beforeAll(async () => {
    const sql = getSqlClient()
    await sql`
      insert into workspaces (id, name, type)
      values
        (${workspaceA}, 'Job integration A', 'team'),
        (${workspaceB}, 'Job integration B', 'team')
    `
    store = new PostgresJobStore(sql)
  })

  afterAll(async () => {
    const sql = getSqlClient()
    await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
    await closeDatabase()
  })

  afterEach(async () => {
    const sql = getSqlClient()
    await sql`delete from jobs where workspace_id in (${workspaceA}, ${workspaceB})`
  })

  it('enqueues idempotently within a workspace without crossing workspace scope', async () => {
    const request = {
      workspaceId: workspaceA,
      type: 'system.health-probe',
      idempotencyKey: 'same-request',
      payload: { requestedBy: 'integration' },
    } as const

    const first = await enqueueJob(store, request)
    const repeated = await enqueueJob(store, request)
    const otherWorkspace = await enqueueJob(store, {
      ...request,
      workspaceId: workspaceB,
    })

    expect(first.created).toBe(true)
    expect(repeated).toMatchObject({ created: false })
    expect(repeated.job.id).toBe(first.job.id)
    expect(otherWorkspace.job.id).not.toBe(first.job.id)
    await expect(
      store.findForWorkspace(workspaceB, first.job.id),
    ).resolves.toBeNull()
    await expect(
      store.findForWorkspace(workspaceA, first.job.id),
    ).resolves.toMatchObject({ id: first.job.id })
  })

  it('claims once and guards heartbeat and completion by lease owner', async () => {
    await enqueueJob(store, {
      workspaceId: workspaceA,
      type: 'system.health-probe',
      idempotencyKey: 'claim-once',
      payload: {},
    })
    const claimed = await store.claim({
      leaseOwner: 'integration-worker:lease-1',
      leaseDurationMs: 30_000,
      workspaceId: workspaceA,
    })
    expect(claimed).toMatchObject({ state: 'running', attemptCount: 1 })
    if (!claimed) throw new Error('Expected an available job')

    await expect(
      store.heartbeat(claimed.id, 'wrong-owner', 30_000),
    ).resolves.toBe(false)
    await expect(
      store.succeed(claimed.id, 'wrong-owner', { phase: 'complete' }),
    ).resolves.toBe(false)
    await expect(
      store.succeed(claimed.id, 'integration-worker:lease-1', {
        phase: 'complete',
      }),
    ).resolves.toBe(true)
    await expect(
      store.findForWorkspace(workspaceA, claimed.id),
    ).resolves.toMatchObject({ state: 'succeeded', leaseOwner: null })
  })

  it('recovers an expired lease after restart and increments the attempt', async () => {
    const queued = await enqueueJob(store, {
      workspaceId: workspaceA,
      type: 'system.health-probe',
      idempotencyKey: 'restart-recovery',
      payload: {},
      maxAttempts: 3,
    })
    const firstClaim = await store.claim({
      leaseOwner: 'stopped-worker:lease-1',
      leaseDurationMs: 30_000,
      workspaceId: workspaceA,
    })
    expect(firstClaim?.id).toBe(queued.job.id)

    const sql = getSqlClient()
    await sql`
      update jobs set lease_expires_at = now() - interval '1 second'
      where id = ${queued.job.id}
    `
    const recovered = await store.claim({
      leaseOwner: 'replacement-worker:lease-2',
      leaseDurationMs: 30_000,
      workspaceId: workspaceA,
    })

    expect(recovered).toMatchObject({
      id: queued.job.id,
      state: 'running',
      attemptCount: 2,
      leaseOwner: 'replacement-worker:lease-2',
    })
    await expect(
      store.succeed(queued.job.id, 'stopped-worker:lease-1', {}),
    ).resolves.toBe(false)
    await expect(
      store.succeed(queued.job.id, 'replacement-worker:lease-2', {
        recovered: true,
      }),
    ).resolves.toBe(true)
  })
})
