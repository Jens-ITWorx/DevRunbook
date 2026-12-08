import type {
  ClaimJobRequest,
  EnqueueJobRequest,
  JobFailure,
  JobJsonValue,
  JobRecord,
  JobStore,
} from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import { isDeepStrictEqual } from 'node:util'
import type { Sql, TransactionSql } from 'postgres'

import { getSqlClient } from '../index'

interface JobRow {
  id: string
  workspace_id: string | null
  type: string
  state: JobRecord['state']
  idempotency_key: string | null
  payload_json: JobJsonValue
  progress_json: JobJsonValue
  attempt_count: number
  max_attempts: number
  lease_owner: string | null
  lease_expires_at: Date | string | null
  available_at: Date | string
  started_at: Date | string | null
  finished_at: Date | string | null
  error_code: string | null
  error_detail_redacted: string | null
  created_at: Date | string
  updated_at: Date | string
}

type QueryClient = Sql | TransactionSql

function date(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

function nullableDate(value: Date | string | null): Date | null {
  return value === null ? null : date(value)
}

function mapRow(row: JobRow): JobRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    type: row.type,
    state: row.state,
    idempotencyKey: row.idempotency_key ?? '',
    payload: row.payload_json,
    progress: row.progress_json,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: nullableDate(row.lease_expires_at),
    availableAt: date(row.available_at),
    startedAt: nullableDate(row.started_at),
    finishedAt: nullableDate(row.finished_at),
    errorCode: row.error_code,
    errorDetailRedacted: row.error_detail_redacted,
    createdAt: date(row.created_at),
    updatedAt: date(row.updated_at),
  }
}

async function findIdempotent(
  sql: QueryClient,
  request: EnqueueJobRequest,
): Promise<JobRow | undefined> {
  if (request.workspaceId === null) {
    const [row] = await sql<JobRow[]>`
      select * from jobs
      where workspace_id is null
        and type = ${request.type}
        and idempotency_key = ${request.idempotencyKey}
      limit 1
    `
    return row
  }
  const [row] = await sql<JobRow[]>`
    select * from jobs
    where workspace_id = ${request.workspaceId}
      and type = ${request.type}
      and idempotency_key = ${request.idempotencyKey}
    limit 1
  `
  return row
}

function assertSameEnqueue(existing: JobRow, request: EnqueueJobRequest): void {
  if (
    !isDeepStrictEqual(existing.payload_json, request.payload) ||
    existing.max_attempts !== (request.maxAttempts ?? 3)
  ) {
    throw new DomainError(
      'job_idempotency_conflict',
      'Job idempotency key is already associated with different input',
    )
  }
}

/** PostgreSQL queue adapter. Payload JSON is stored as data and is never executed. */
export class PostgresJobStore implements JobStore {
  constructor(private readonly sql: Sql = getSqlClient()) {}

  enqueue(
    request: EnqueueJobRequest,
  ): Promise<{ job: JobRecord; created: boolean }> {
    return this.sql.begin(async (transaction) => {
      const scope = request.workspaceId ?? 'global'
      await transaction`
        select pg_advisory_xact_lock(
          hashtextextended(${`devrunbook:job:${scope}:${request.type}:${request.idempotencyKey}`}, 0)
        )
      `
      const existing = await findIdempotent(transaction, request)
      if (existing) {
        assertSameEnqueue(existing, request)
        return { job: mapRow(existing), created: false }
      }

      const explicitlyAvailableAt = request.availableAt?.toISOString() ?? null

      const [inserted] = await transaction<JobRow[]>`
        insert into jobs (
          workspace_id, type, state, idempotency_key, payload_json,
          progress_json, max_attempts, available_at
        ) values (
          ${request.workspaceId}, ${request.type}, 'queued',
          ${request.idempotencyKey}, ${JSON.stringify(request.payload)}::jsonb,
          '{}'::jsonb, ${request.maxAttempts ?? 3},
          coalesce(${explicitlyAvailableAt}::timestamptz, now())
        )
        returning *
      `
      if (!inserted) throw new Error('Job insert did not return a row')
      return { job: mapRow(inserted), created: true }
    }) as Promise<{ job: JobRecord; created: boolean }>
  }

  async claim(request: ClaimJobRequest): Promise<JobRecord | null> {
    return this.sql.begin(async (transaction) => {
      await transaction`
        update jobs
        set state = 'failed',
            finished_at = now(),
            lease_owner = null,
            lease_expires_at = null,
            error_code = 'job_retry_exhausted',
            error_detail_redacted = 'Retry limit reached after a worker lease expired',
            updated_at = now()
        where state = 'running'
          and lease_expires_at <= now()
          and attempt_count >= max_attempts
      `
      await transaction`
        update jobs
        set state = 'queued',
            available_at = now(),
            lease_owner = null,
            lease_expires_at = null,
            error_code = 'job_lease_expired',
            error_detail_redacted = 'Previous worker lease expired; job returned to the queue',
            updated_at = now()
        where state = 'running'
          and lease_expires_at <= now()
          and attempt_count < max_attempts
      `

      const leaseMilliseconds = Math.floor(request.leaseDurationMs)
      const rows =
        request.workspaceId === undefined
          ? await transaction<JobRow[]>`
              with candidate as (
                select id from jobs
                where state = 'queued' and available_at <= now()
                order by available_at, created_at
                for update skip locked
                limit 1
              )
              update jobs
              set state = 'running',
                  attempt_count = attempt_count + 1,
                  lease_owner = ${request.leaseOwner},
                  lease_expires_at = now() + (${leaseMilliseconds} * interval '1 millisecond'),
                  started_at = coalesce(started_at, now()),
                  finished_at = null,
                  error_code = null,
                  error_detail_redacted = null,
                  updated_at = now()
              from candidate
              where jobs.id = candidate.id
              returning jobs.*
            `
          : await transaction<JobRow[]>`
              with candidate as (
                select id from jobs
                where state = 'queued'
                  and available_at <= now()
                  and workspace_id = ${request.workspaceId}
                order by available_at, created_at
                for update skip locked
                limit 1
              )
              update jobs
              set state = 'running',
                  attempt_count = attempt_count + 1,
                  lease_owner = ${request.leaseOwner},
                  lease_expires_at = now() + (${leaseMilliseconds} * interval '1 millisecond'),
                  started_at = coalesce(started_at, now()),
                  finished_at = null,
                  error_code = null,
                  error_detail_redacted = null,
                  updated_at = now()
              from candidate
              where jobs.id = candidate.id
              returning jobs.*
            `
      return rows[0] ? mapRow(rows[0]) : null
    }) as Promise<JobRecord | null>
  }

  async heartbeat(
    jobId: string,
    leaseOwner: string,
    leaseDurationMs: number,
  ): Promise<boolean> {
    const milliseconds = Math.floor(leaseDurationMs)
    const rows = await this.sql<{ id: string }[]>`
      update jobs
      set lease_expires_at = now() + (${milliseconds} * interval '1 millisecond'),
          updated_at = now()
      where id = ${jobId}
        and state = 'running'
        and lease_owner = ${leaseOwner}
        and lease_expires_at > now()
      returning id
    `
    return rows.length === 1
  }

  async succeed(
    jobId: string,
    leaseOwner: string,
    progress: JobJsonValue,
  ): Promise<boolean> {
    const rows = await this.sql<{ id: string }[]>`
      update jobs
      set state = 'succeeded',
          progress_json = ${JSON.stringify(progress)}::jsonb,
          finished_at = now(), lease_owner = null, lease_expires_at = null,
          error_code = null, error_detail_redacted = null, updated_at = now()
      where id = ${jobId} and state = 'running' and lease_owner = ${leaseOwner}
      returning id
    `
    return rows.length === 1
  }

  async retry(
    jobId: string,
    leaseOwner: string,
    failure: JobFailure,
    availableAt: Date,
  ): Promise<boolean> {
    const rows = await this.sql<{ id: string }[]>`
      update jobs
      set state = 'queued',
          available_at = ${availableAt.toISOString()}::timestamptz,
          lease_owner = null, lease_expires_at = null,
          error_code = ${failure.code},
          error_detail_redacted = ${failure.detailRedacted}, updated_at = now()
      where id = ${jobId} and state = 'running' and lease_owner = ${leaseOwner}
        and attempt_count < max_attempts
      returning id
    `
    return rows.length === 1
  }

  async fail(
    jobId: string,
    leaseOwner: string,
    failure: JobFailure,
  ): Promise<boolean> {
    const rows = await this.sql<{ id: string }[]>`
      update jobs
      set state = 'failed', finished_at = now(),
          lease_owner = null, lease_expires_at = null,
          error_code = ${failure.code},
          error_detail_redacted = ${failure.detailRedacted}, updated_at = now()
      where id = ${jobId} and state = 'running' and lease_owner = ${leaseOwner}
      returning id
    `
    return rows.length === 1
  }

  async findForWorkspace(
    workspaceId: string,
    jobId: string,
  ): Promise<JobRecord | null> {
    const [row] = await this.sql<JobRow[]>`
      select * from jobs where id = ${jobId} and workspace_id = ${workspaceId}
      limit 1
    `
    return row ? mapRow(row) : null
  }
}
