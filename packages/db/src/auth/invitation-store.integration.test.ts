import { randomUUID } from 'node:crypto'

import {
  acceptInvitation,
  issueInvitation,
  TokenDigester,
} from '@devrunbook/application'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import { DrizzleInvitationStore } from './invitation-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

describe.skipIf(!databaseIntegration)('invitation persistence', () => {
  const ownerId = randomUUID()
  const teamWorkspaceId = randomUUID()
  const email = `invite-${randomUUID()}@example.invalid`
  const rawToken = 'database-invitation-token-with-enough-entropy'
  const digester = new TokenDigester(Buffer.alloc(32, 5))
  let store: DrizzleInvitationStore
  let invitedUserId: string | undefined
  let personalWorkspaceId: string | undefined

  beforeAll(async () => {
    store = new DrizzleInvitationStore()
    const sql = getSqlClient()
    await sql`
      insert into users (id, email, display_name, password_hash, instance_role, status)
      values (${ownerId}, ${`owner-${ownerId}@example.invalid`}, 'Owner', 'test-hash', 'instance_owner', 'active')
    `
    await sql`
      insert into workspaces (id, name, type)
      values (${teamWorkspaceId}, 'Invitation team', 'team')
    `
    await sql`
      insert into workspace_memberships (workspace_id, user_id, role)
      values (${teamWorkspaceId}, ${ownerId}, 'owner')
    `
  })

  afterAll(async () => {
    const sql = getSqlClient()
    await sql`delete from invitations where created_by = ${ownerId}`
    if (invitedUserId) await sql`delete from users where id = ${invitedUserId}`
    await sql`delete from users where id = ${ownerId}`
    if (personalWorkspaceId) {
      await sql`delete from workspaces where id = ${personalWorkspaceId}`
    }
    await sql`delete from workspaces where id = ${teamWorkspaceId}`
    await closeDatabase()
  })

  it('atomically accepts once with bound memberships and safe audits', async () => {
    const issued = await issueInvitation(
      {
        store,
        digester,
        publicBaseUrl: 'https://runbook.example.test',
        now: () => new Date('2026-07-27T12:00:00.000Z'),
        generateToken: () => rawToken,
      },
      {
        actorUserId: ownerId,
        email,
        instanceRole: 'user',
        workspaceId: teamWorkspaceId,
        workspaceRole: 'viewer',
      },
    )
    expect(issued.inviteUrl).toContain('#token=')
    const sql = getSqlClient()
    const [stored] = await sql<{ token_hash: string }[]>`
      select token_hash from invitations where id = ${issued.id}
    `
    expect(stored?.token_hash).toBe(digester.digest(rawToken))
    expect(stored?.token_hash).not.toContain(rawToken)

    const accepted = await acceptInvitation(
      { store, digester, now: () => new Date('2026-07-27T13:00:00.000Z') },
      {
        rawToken,
        displayName: 'Invited User',
        passwordHash: 'test-password-hash',
      },
    )
    invitedUserId = accepted.userId
    const memberships = await sql<{ workspace_id: string; role: string }[]>`
      select workspace_id, role from workspace_memberships
      where user_id = ${accepted.userId} order by role
    `
    expect(memberships).toHaveLength(2)
    expect(memberships).toContainEqual({
      workspace_id: teamWorkspaceId,
      role: 'viewer',
    })
    personalWorkspaceId = memberships.find(
      (item) => item.role === 'owner',
    )?.workspace_id
    await expect(
      acceptInvitation(
        { store, digester, now: () => new Date('2026-07-27T13:01:00.000Z') },
        { rawToken, displayName: 'Replay', passwordHash: 'another-hash' },
      ),
    ).rejects.toMatchObject({ code: 'invalid_invitation' })
    const audits = await sql<{ action: string }[]>`
      select action from audit_events
      where resource_id in (${issued.id}, ${accepted.userId}) order by action
    `
    expect(audits.map((event) => event.action)).toEqual([
      'invitation.accepted',
      'invitation.created',
      'user.created',
    ])
  })
})
