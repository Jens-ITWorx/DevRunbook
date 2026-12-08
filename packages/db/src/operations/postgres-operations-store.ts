import type {
  AuditEventRecord,
  JobJsonValue,
  JobState,
  OperationsJob,
  OperationsPage,
  OperationsScope,
  OperationsStore,
} from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import type { Sql, TransactionSql } from 'postgres'

import { getSqlClient } from '../index'

interface CursorValue {
  readonly timestamp: string
  readonly id: string
}

interface JobRow {
  id: string
  workspace_id: string | null
  type: string
  state: JobState
  progress_json: JobJsonValue
  attempt_count: number
  max_attempts: number
  error_code: string | null
  error_detail_redacted: string | null
  created_at: Date | string
  updated_at: Date | string
}

interface AuditRow {
  id: string
  occurred_at: Date | string
  actor_user_id: string | null
  workspace_id: string | null
  action: string
  resource_type: string
  resource_id: string | null
  outcome: AuditEventRecord['outcome']
  metadata_json: Readonly<Record<string, unknown>>
}

type QueryClient = Sql | TransactionSql

function date(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value)
}

function encodeCursor(timestamp: Date, id: string): string {
  return Buffer.from(
    JSON.stringify({ timestamp: timestamp.toISOString(), id }),
    'utf8',
  ).toString('base64url')
}

function decodeCursor(value: string | null): CursorValue | null {
  if (value === null) return null
  try {
    const parsed = JSON.parse(
      Buffer.from(value, 'base64url').toString('utf8'),
    ) as {
      timestamp?: unknown
      id?: unknown
    }
    if (
      typeof parsed.timestamp !== 'string' ||
      !Number.isFinite(Date.parse(parsed.timestamp)) ||
      typeof parsed.id !== 'string' ||
      !/^[0-9a-f-]{36}$/iu.test(parsed.id)
    ) {
      throw new Error('invalid cursor')
    }
    return { timestamp: parsed.timestamp, id: parsed.id }
  } catch {
    throw new DomainError(
      'operations_cursor_invalid',
      'Operations cursor is invalid',
    )
  }
}

function retryable(
  row: Pick<JobRow, 'state' | 'error_code' | 'max_attempts'>,
): boolean {
  if (row.state !== 'failed' || row.max_attempts >= 20 || !row.error_code)
    return false
  return (
    row.error_code === 'job_retry_exhausted' ||
    row.error_code === 'job_lease_expired' ||
    row.error_code === 'job_handler_failed' ||
    /^repository_snapshot_(?:lease_lost|target_pending|cancelled|rate_limited|remote_unavailable|tls_error)$/u.test(
      row.error_code,
    )
  )
}

function job(row: JobRow): OperationsJob {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    type: row.type,
    state: row.state,
    progress: row.progress_json,
    attemptCount: row.attempt_count,
    maxAttempts: row.max_attempts,
    errorCode: row.error_code,
    errorDetail: row.error_detail_redacted,
    retryable: retryable(row),
    createdAt: date(row.created_at),
    updatedAt: date(row.updated_at),
  }
}

function audit(row: AuditRow): AuditEventRecord {
  return {
    id: row.id,
    occurredAt: date(row.occurred_at),
    actorUserId: row.actor_user_id,
    workspaceId: row.workspace_id,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    outcome: row.outcome,
    metadata: row.metadata_json,
  }
}

function page<T extends { readonly id: string }>(
  rows: readonly T[],
  limit: number,
  timestamp: (row: T) => Date,
): OperationsPage<T> {
  const items = rows.slice(0, limit)
  const last = items.at(-1)
  return {
    items,
    nextCursor:
      rows.length > limit && last
        ? encodeCursor(timestamp(last), last.id)
        : null,
  }
}

async function findJobRow(
  sql: QueryClient,
  scope: OperationsScope,
  jobId: string,
  lock = false,
): Promise<JobRow | undefined> {
  const rows =
    scope.kind === 'instance'
      ? lock
        ? await sql<JobRow[]>`
            select id, workspace_id, type, state, progress_json, attempt_count,
                   max_attempts, error_code, error_detail_redacted, created_at, updated_at
            from jobs where id = ${jobId} for update
          `
        : await sql<JobRow[]>`
            select id, workspace_id, type, state, progress_json, attempt_count,
                   max_attempts, error_code, error_detail_redacted, created_at, updated_at
            from jobs where id = ${jobId}
          `
      : lock
        ? await sql<JobRow[]>`
            select id, workspace_id, type, state, progress_json, attempt_count,
                   max_attempts, error_code, error_detail_redacted, created_at, updated_at
            from jobs where id = ${jobId} and workspace_id = ${scope.workspaceId}
            for update
          `
        : await sql<JobRow[]>`
            select id, workspace_id, type, state, progress_json, attempt_count,
                   max_attempts, error_code, error_detail_redacted, created_at, updated_at
            from jobs where id = ${jobId} and workspace_id = ${scope.workspaceId}
          `
  return rows[0]
}

export class PostgresOperationsStore implements OperationsStore {
  constructor(private readonly sql: Sql = getSqlClient()) {}

  async listJobs(request: {
    scope: OperationsScope
    cursor: string | null
    limit: number
    state?: JobState
  }): Promise<OperationsPage<OperationsJob>> {
    const cursor = decodeCursor(request.cursor)
    const rows = await this.sql<JobRow[]>`
      select id, workspace_id, type, state, progress_json, attempt_count,
             max_attempts, error_code, error_detail_redacted, created_at, updated_at
      from jobs
      where (${request.scope.kind === 'instance'} or workspace_id = ${request.scope.kind === 'workspace' ? request.scope.workspaceId : null})
        and (${request.state ?? null}::text is null or state = ${request.state ?? null})
        and (${cursor?.timestamp ?? null}::timestamptz is null or (created_at, id) < (${cursor?.timestamp ?? null}::timestamptz, ${cursor?.id ?? null}::uuid))
      order by created_at desc, id desc
      limit ${request.limit + 1}
    `
    return page(rows.map(job), request.limit, (item) => item.createdAt)
  }

  async findJob(
    scope: OperationsScope,
    jobId: string,
  ): Promise<OperationsJob | null> {
    const row = await findJobRow(this.sql, scope, jobId)
    return row ? job(row) : null
  }

  retryJob(request: {
    scope: OperationsScope
    jobId: string
    actorUserId: string
    workspaceId: string | null
  }): Promise<'retried' | 'not-found' | 'not-retryable'> {
    return this.sql.begin(async (transaction) => {
      const existing = await findJobRow(
        transaction,
        request.scope,
        request.jobId,
        true,
      )
      if (!existing) return 'not-found'
      if (!retryable(existing)) return 'not-retryable'
      await transaction`
        update jobs
        set state = 'queued', available_at = now(), finished_at = null,
            lease_owner = null, lease_expires_at = null,
            max_attempts = greatest(max_attempts, attempt_count + 1),
            error_code = null, error_detail_redacted = null, updated_at = now()
        where id = ${existing.id}
      `
      await transaction`
        insert into audit_events (
          actor_user_id, workspace_id, action, resource_type,
          resource_id, outcome, metadata_json
        ) values (
          ${request.actorUserId}, ${existing.workspace_id},
          'job.retry_requested', 'job', ${existing.id}, 'success',
          ${JSON.stringify({
            jobType: existing.type,
            priorErrorCode: existing.error_code,
            priorAttemptCount: existing.attempt_count,
          })}::jsonb
        )
      `
      return 'retried'
    }) as Promise<'retried' | 'not-found' | 'not-retryable'>
  }

  async listAuditEvents(request: {
    scope: OperationsScope
    cursor: string | null
    limit: number
    action?: string
    workspaceId?: string
  }): Promise<OperationsPage<AuditEventRecord>> {
    const cursor = decodeCursor(request.cursor)
    const workspaceFilter =
      request.scope.kind === 'workspace'
        ? request.scope.workspaceId
        : (request.workspaceId ?? null)
    const rows = await this.sql<AuditRow[]>`
      select id, occurred_at, actor_user_id, workspace_id, action,
             resource_type, resource_id, outcome, metadata_json
      from audit_events
      where (${request.scope.kind === 'instance'} or workspace_id = ${request.scope.kind === 'workspace' ? request.scope.workspaceId : null})
        and (${workspaceFilter}::uuid is null or workspace_id = ${workspaceFilter}::uuid)
        and (${request.action ?? null}::text is null or action = ${request.action ?? null})
        and (${cursor?.timestamp ?? null}::timestamptz is null or (occurred_at, id) < (${cursor?.timestamp ?? null}::timestamptz, ${cursor?.id ?? null}::uuid))
      order by occurred_at desc, id desc
      limit ${request.limit + 1}
    `
    return page(rows.map(audit), request.limit, (item) => item.occurredAt)
  }
}
