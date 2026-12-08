import { createHash, randomUUID } from 'node:crypto'
import type { Sql } from 'postgres'

import { getSqlClient } from '../index'

interface DueRepositoryRow {
  repository_id: string
  workspace_id: string
  integration_id: string
  requested_by: string
}

export interface RepositoryRefreshScheduleResult {
  readonly examined: number
  readonly queued: number
}

/** Database-backed periodic planner. The queue's unique key is the restart lock. */
export class RepositoryRefreshScheduler {
  constructor(private readonly sql: Sql = getSqlClient()) {}

  async plan(request: {
    readonly staleAfterHours: number
    readonly batchSize?: number
    readonly now?: Date
  }): Promise<RepositoryRefreshScheduleResult> {
    const now = request.now ?? new Date()
    const staleAfterHours = Math.max(1, Math.floor(request.staleAfterHours))
    const batchSize = Math.min(500, Math.max(1, request.batchSize ?? 100))
    const bucket = Math.floor(now.getTime() / (staleAfterHours * 3_600_000))

    return this.sql.begin(async (transaction) => {
      const due = await transaction<DueRepositoryRow[]>`
        select r.id as repository_id, r.workspace_id, r.integration_id,
               i.created_by as requested_by
        from repositories r
        join integrations i on i.id = r.integration_id
        where r.source_type = 'gitea'
          and r.archived = false
          and i.type = 'gitea'
          and i.status <> 'disabled'
          and not exists (
            select 1 from jobs j
            where j.workspace_id = r.workspace_id
              and j.type = 'gitea.repository-snapshot'
              and j.state in ('queued', 'running')
              and j.payload_json->>'repositoryId' = r.id::text
          )
          and coalesce((
            select max(s.captured_at) from repository_snapshots s
            where s.repository_id = r.id and s.state = 'complete'
          ), '-infinity'::timestamptz) <= ${now.toISOString()}::timestamptz - (${staleAfterHours} * interval '1 hour')
        order by r.updated_at asc, r.id asc
        limit ${batchSize}
        for update of r skip locked
      `
      let queued = 0
      for (const candidate of due) {
        const jobId = randomUUID()
        const snapshotId = randomUUID()
        const idempotencyKey = createHash('sha256')
          .update(
            `scheduled-repository-refresh-v1\0${candidate.repository_id}\0${bucket}`,
          )
          .digest('hex')
        const payload = {
          schemaVersion: 1,
          workspaceId: candidate.workspace_id,
          repositoryId: candidate.repository_id,
          integrationId: candidate.integration_id,
          requestedBy: candidate.requested_by,
          collectionMode: 'bounded-read-only',
          profileRevisionPolicy: 'create-initial-only',
        }
        const inserted = await transaction<{ id: string }[]>`
          insert into jobs (
            id, workspace_id, type, state, idempotency_key, payload_json,
            progress_json, max_attempts, available_at, created_at, updated_at
          ) values (
            ${jobId}, ${candidate.workspace_id}, 'gitea.repository-snapshot',
            'queued', ${idempotencyKey}, ${JSON.stringify(payload)}::jsonb,
            '{}'::jsonb, 3, ${now.toISOString()}, ${now.toISOString()}, ${now.toISOString()}
          ) on conflict do nothing returning id
        `
        if (!inserted[0]) continue
        await transaction`
          insert into repository_snapshots (
            id, repository_id, integration_id, state,
            capability_snapshot_json, evidence_json, sync_job_id, created_at
          ) values (
            ${snapshotId}, ${candidate.repository_id}, ${candidate.integration_id},
            'collecting', '{}'::jsonb, '{}'::jsonb, ${jobId}, ${now.toISOString()}
          )
        `
        queued += 1
      }
      return { examined: due.length, queued }
    }) as Promise<RepositoryRefreshScheduleResult>
  }
}
