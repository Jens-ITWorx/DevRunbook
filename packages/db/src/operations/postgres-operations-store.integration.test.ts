import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import { PostgresOperationsStore } from './postgres-operations-store'
import { PostgresSystemStatusStore } from './postgres-system-status-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

describe.skipIf(!databaseIntegration)(
  'PostgresOperationsStore integration',
  () => {
    const userId = randomUUID()
    const workspaceA = randomUUID()
    const workspaceB = randomUUID()
    const jobA = randomUUID()
    const jobB = randomUUID()
    let store: PostgresOperationsStore

    beforeAll(async () => {
      const sql = getSqlClient()
      await sql`
      insert into users (
        id, email, display_name, password_hash, email_verified,
        instance_role, status
      ) values (
        ${userId}, ${`ops-${userId}@example.test`}, 'Operations tester',
        'test-only-hash', true, 'user', 'active'
      )
    `
      await sql`
      insert into workspaces (id, name, type)
      values (${workspaceA}, 'Ops A', 'team'), (${workspaceB}, 'Ops B', 'team')
    `
      await sql`
      insert into jobs (
        id, workspace_id, type, state, idempotency_key, progress_json,
        attempt_count, max_attempts, error_code, error_detail_redacted
      ) values
        (${jobA}, ${workspaceA}, 'gitea.repository-snapshot', 'failed',
         'ops-retry-a', '{}'::jsonb, 3, 3, 'job_retry_exhausted',
         'Retry limit reached after a transient source failure'),
        (${jobB}, ${workspaceB}, 'gitea.repository-snapshot', 'failed',
         'ops-retry-b', '{}'::jsonb, 1, 3, 'repository_snapshot_not_found',
         'Repository snapshot is unavailable')
    `
      await sql`
      insert into audit_events (
        actor_user_id, workspace_id, action, resource_type, resource_id, outcome
      ) values
        (${userId}, ${workspaceA}, 'ops.fixture.a', 'job', ${jobA}, 'success'),
        (${userId}, ${workspaceB}, 'ops.fixture.b', 'job', ${jobB}, 'success')
    `
      store = new PostgresOperationsStore(sql)
    })

    afterAll(async () => {
      const sql = getSqlClient()
      await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
      await sql`delete from users where id = ${userId}`
      await closeDatabase()
    })

    it('paginates jobs and audit events without crossing workspace scope', async () => {
      const jobs = await store.listJobs({
        scope: { kind: 'workspace', workspaceId: workspaceA },
        cursor: null,
        limit: 1,
      })
      const audit = await store.listAuditEvents({
        scope: { kind: 'workspace', workspaceId: workspaceA },
        cursor: null,
        limit: 10,
      })
      await expect(
        store.findJob({ kind: 'workspace', workspaceId: workspaceA }, jobB),
      ).resolves.toBeNull()
      expect(jobs.items.map((item) => item.id)).toEqual([jobA])
      expect(audit.items.map((item) => item.action)).toContain('ops.fixture.a')
      expect(audit.items.map((item) => item.action)).not.toContain(
        'ops.fixture.b',
      )
    })

    it('reports scoped failures and never invents backup evidence', async () => {
      const status = await new PostgresSystemStatusStore(getSqlClient()).read(
        workspaceA,
      )
      expect(status).toMatchObject({
        failedJobs: 1,
        lastObservedBackupAt: null,
      })
      expect(status.databaseBytes).toBeGreaterThan(0)
      expect(status.schemaMigrationCount).toBeGreaterThan(0)
    })

    it('requeues only an allowlisted retryable terminal job and audits atomically', async () => {
      await expect(
        store.retryJob({
          scope: { kind: 'workspace', workspaceId: workspaceA },
          jobId: jobA,
          actorUserId: userId,
          workspaceId: workspaceA,
        }),
      ).resolves.toBe('retried')
      await expect(
        store.retryJob({
          scope: { kind: 'instance' },
          jobId: jobB,
          actorUserId: userId,
          workspaceId: null,
        }),
      ).resolves.toBe('not-retryable')

      const sql = getSqlClient()
      const [retried] = await sql<
        { state: string; max_attempts: number; error_code: string | null }[]
      >`select state, max_attempts, error_code from jobs where id = ${jobA}`
      const [audit] = await sql<{ count: number }[]>`
      select count(*)::int as count from audit_events
      where action = 'job.retry_requested' and resource_id = ${jobA}
    `
      expect(retried).toEqual({
        state: 'queued',
        max_attempts: 4,
        error_code: null,
      })
      expect(audit?.count).toBe(1)
    })
  },
)
