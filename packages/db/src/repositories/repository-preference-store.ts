import type {
  RepositoryPreference,
  RepositoryPreferenceStore,
} from '@devrunbook/application'

import { getSqlClient } from '../index'

export class PostgresRepositoryPreferenceStore implements RepositoryPreferenceStore {
  async list(input: {
    readonly workspaceId: string
    readonly userId: string
  }): Promise<readonly RepositoryPreference[]> {
    const sql = getSqlClient()
    const rows = await sql<
      {
        repository_id: string
        favorite: boolean
        last_used_at: Date | string | null
      }[]
    >`
      select preference.repository_id, preference.favorite, preference.last_used_at
      from repository_preferences preference
      join repositories repository on repository.id = preference.repository_id
      where preference.workspace_id = ${input.workspaceId}
        and preference.user_id = ${input.userId}
        and repository.workspace_id = ${input.workspaceId}
        and repository.archived = false
      order by preference.favorite desc, preference.last_used_at desc nulls last,
               preference.repository_id
    `
    return rows.map((row) => ({
      repositoryId: row.repository_id,
      favorite: row.favorite,
      lastUsedAt:
        row.last_used_at === null
          ? null
          : row.last_used_at instanceof Date
            ? row.last_used_at
            : new Date(row.last_used_at),
    }))
  }

  async set(input: {
    readonly workspaceId: string
    readonly userId: string
    readonly repositoryId: string
    readonly favorite?: boolean
    readonly markUsed?: boolean
  }): Promise<boolean> {
    const sql = getSqlClient()
    const favorite = input.favorite ?? null
    const markUsed = input.markUsed === true
    const rows = await sql<{ repository_id: string }[]>`
      insert into repository_preferences (
        workspace_id, user_id, repository_id, favorite, last_used_at
      )
      select ${input.workspaceId}, ${input.userId}, repository.id,
             ${favorite ?? false},
             case when ${markUsed} then now() else null end
      from repositories repository
      where repository.id = ${input.repositoryId}
        and repository.workspace_id = ${input.workspaceId}
        and repository.archived = false
      on conflict (workspace_id, user_id, repository_id) do update
      set favorite = case
            when ${favorite}::boolean is null then repository_preferences.favorite
            else ${favorite}::boolean
          end,
          last_used_at = case
            when ${markUsed} then now()
            else repository_preferences.last_used_at
          end,
          updated_at = now()
      returning repository_id
    `
    return rows.length === 1
  }
}
