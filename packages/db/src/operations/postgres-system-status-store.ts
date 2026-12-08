import type { Sql } from 'postgres'

import { getSqlClient } from '../index'

export interface SystemStatusRecord {
  readonly databaseBytes: number
  readonly artifactBytes: number
  readonly failedJobs: number
  readonly lastGiteaSyncAt: Date | null
  readonly lastObservedBackupAt: Date | null
  readonly schemaMigrationCount: number
}

interface StatusRow {
  database_bytes: string | number
  artifact_bytes: string | number
  failed_jobs: string | number
  last_gitea_sync_at: Date | string | null
  last_observed_backup_at: Date | string | null
  schema_migration_count: string | number
}

const date = (value: Date | string | null) =>
  value === null ? null : value instanceof Date ? value : new Date(value)

/** Read-only operational projection; backup evidence is never inferred. */
export class PostgresSystemStatusStore {
  constructor(private readonly sql: Sql = getSqlClient()) {}

  async read(workspaceId: string | null): Promise<SystemStatusRecord> {
    const [row] = await this.sql<StatusRow[]>`
      select
        pg_database_size(current_database()) as database_bytes,
        coalesce((select sum(size_bytes) from generated_artifacts), 0) as artifact_bytes,
        (select count(*) from jobs
          where state = 'failed'
            and (${workspaceId}::uuid is null or workspace_id = ${workspaceId}::uuid)
        ) as failed_jobs,
        (select max(s.captured_at) from repository_snapshots s
          join repositories r on r.id = s.repository_id
          where s.state = 'complete'
            and (${workspaceId}::uuid is null or r.workspace_id = ${workspaceId}::uuid)
        ) as last_gitea_sync_at,
        (select max(occurred_at) from audit_events
          where action = 'backup.observed'
            and outcome = 'success'
            and (${workspaceId}::uuid is null or workspace_id = ${workspaceId}::uuid)
        ) as last_observed_backup_at,
        (select count(*) from drizzle.__drizzle_migrations) as schema_migration_count
    `
    if (!row) throw new Error('System status query returned no row')
    return {
      databaseBytes: Number(row.database_bytes),
      artifactBytes: Number(row.artifact_bytes),
      failedJobs: Number(row.failed_jobs),
      lastGiteaSyncAt: date(row.last_gitea_sync_at),
      lastObservedBackupAt: date(row.last_observed_backup_at),
      schemaMigrationCount: Number(row.schema_migration_count),
    }
  }
}
