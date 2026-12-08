import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import { DrizzlePersonalDataStore } from './personal-data-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

describe.skipIf(!databaseIntegration)('personal data lifecycle', () => {
  const userId = randomUUID()
  const workspaceId = randomUUID()
  const sessionId = randomUUID()
  let store: DrizzlePersonalDataStore

  beforeAll(async () => {
    store = new DrizzlePersonalDataStore()
    const sql = getSqlClient()
    await sql`
      insert into users (id, email, display_name, password_hash, instance_role, status)
      values (${userId}, ${`personal-${userId}@example.invalid`}, 'Personal User', 'private-password-hash', 'user', 'active')
    `
    await sql`insert into workspaces (id, name, type) values (${workspaceId}, 'Personal data', 'personal')`
    await sql`
      insert into workspace_memberships (workspace_id, user_id, role)
      values (${workspaceId}, ${userId}, 'owner')
    `
    await sql`
      insert into auth_sessions (
        id, user_id, token_hash, idle_expires_at, absolute_expires_at
      ) values (
        ${sessionId}, ${userId}, ${`hmac-sha256:v1:${'a'.repeat(64)}`},
        now() + interval '1 day', now() + interval '30 days'
      )
    `
  })

  afterAll(async () => {
    const sql = getSqlClient()
    await sql`delete from users where id = ${userId}`
    await sql`delete from workspaces where id = ${workspaceId}`
    await closeDatabase()
  })

  it('exports safe data then irreversibly anonymizes identity and sessions', async () => {
    const exported = await store.exportForUser(userId)
    expect(exported).toMatchObject({
      schemaVersion: 'devrunbook.personal-data/v1',
      profile: { id: userId, displayName: 'Personal User' },
    })
    const serialized = JSON.stringify(exported)
    expect(serialized).not.toContain('private-password-hash')
    expect(serialized).not.toContain('token_hash')

    await expect(
      store.anonymizeUser({
        userId,
        requestId: 'personal-data-integration',
        now: new Date('2026-07-27T14:00:00.000Z'),
      }),
    ).resolves.toBe(true)
    const sql = getSqlClient()
    const [identity] = await sql<
      {
        email: string
        display_name: string
        status: string
        deleted_at: Date
      }[]
    >`select email, display_name, status, deleted_at from users where id = ${userId}`
    expect(identity).toMatchObject({
      email: `deleted-${userId}@deleted.invalid`,
      display_name: 'Deleted user',
      status: 'pending_deletion',
    })
    const [session] = await sql<{ revoked_at: Date | null }[]>`
      select revoked_at from auth_sessions where id = ${sessionId}
    `
    expect(session?.revoked_at).not.toBeNull()
    const [audit] = await sql<{ action: string; metadata_json: unknown }[]>`
      select action, metadata_json from audit_events
      where resource_id = ${userId} and action = 'user.personal_data.deleted'
    `
    expect(audit).toMatchObject({ action: 'user.personal_data.deleted' })
    await expect(store.exportForUser(userId)).resolves.toBeNull()
  })
})
