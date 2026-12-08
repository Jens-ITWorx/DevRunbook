import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import { PostgresRepositoryPreferenceStore } from './repository-preference-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

describe.skipIf(!databaseIntegration)(
  'PostgresRepositoryPreferenceStore integration',
  () => {
    const workspaceA = randomUUID()
    const workspaceB = randomUUID()
    const userA = randomUUID()
    const userB = randomUUID()
    const repositoryA = randomUUID()
    const repositoryB = randomUUID()
    const store = new PostgresRepositoryPreferenceStore()

    beforeAll(async () => {
      const sql = getSqlClient()
      await sql`
        insert into users (id, email, display_name, password_hash, instance_role, status)
        values
          (${userA}, ${`preference-a-${userA}@example.invalid`}, 'Preference A', 'test-only', 'user', 'active'),
          (${userB}, ${`preference-b-${userB}@example.invalid`}, 'Preference B', 'test-only', 'user', 'active')
      `
      await sql`
        insert into workspaces (id, name, type)
        values (${workspaceA}, 'Preference A', 'team'), (${workspaceB}, 'Preference B', 'team')
      `
      await sql`
        insert into repositories (
          id, workspace_id, source_type, display_name, default_branch
        ) values
          (${repositoryA}, ${workspaceA}, 'manual', 'Repository A', 'main'),
          (${repositoryB}, ${workspaceB}, 'manual', 'Repository B', 'main')
      `
    })

    afterAll(async () => {
      const sql = getSqlClient()
      await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
      await sql`delete from users where id in (${userA}, ${userB})`
      await closeDatabase()
    })

    it('persists favorites and recency for exactly one workspace and user', async () => {
      await expect(
        store.set({
          workspaceId: workspaceA,
          userId: userA,
          repositoryId: repositoryA,
          favorite: true,
          markUsed: true,
        }),
      ).resolves.toBe(true)
      await expect(
        store.list({ workspaceId: workspaceA, userId: userA }),
      ).resolves.toEqual([
        expect.objectContaining({
          repositoryId: repositoryA,
          favorite: true,
          lastUsedAt: expect.any(Date),
        }),
      ])
      await expect(
        store.list({ workspaceId: workspaceA, userId: userB }),
      ).resolves.toEqual([])
    })

    it('denies cross-workspace, missing and archived repository mutations', async () => {
      await expect(
        store.set({
          workspaceId: workspaceA,
          userId: userA,
          repositoryId: repositoryB,
          favorite: true,
        }),
      ).resolves.toBe(false)
      await expect(
        store.set({
          workspaceId: workspaceA,
          userId: userA,
          repositoryId: randomUUID(),
          favorite: true,
        }),
      ).resolves.toBe(false)
      const sql = getSqlClient()
      await sql`update repositories set archived = true where id = ${repositoryA}`
      await expect(
        store.set({
          workspaceId: workspaceA,
          userId: userA,
          repositoryId: repositoryA,
          favorite: false,
        }),
      ).resolves.toBe(false)
    })
  },
)
