import { describe, expect, it, vi } from 'vitest'

import type { ActorContext } from '@devrunbook/application'
import {
  handleAcceptInvitation,
  handleCreateInvitation,
  type InvitationHttpDependencies,
} from './invitation-http'

const origin = 'https://runbook.example.test'
const actor: ActorContext = {
  userId: '00000000-0000-4000-8000-000000000001',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  workspaceRole: 'owner',
  instanceRole: 'instance_owner',
}

function dependencies(
  overrides: Partial<InvitationHttpDependencies> = {},
): InvitationHttpDependencies {
  return {
    publicBaseUrl: origin,
    resolveActor: vi.fn().mockResolvedValue(actor),
    create: vi.fn().mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000003',
      email: 'new@example.test',
      expiresAt: new Date('2026-07-28T12:00:00.000Z'),
      inviteUrl: `${origin}/accept-invitation#token=secret`,
    }),
    consume: vi.fn().mockResolvedValue(true),
    ...overrides,
  }
}

function post(path: string, body: unknown, requestOrigin = origin) {
  return new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: requestOrigin },
    body: JSON.stringify(body),
  })
}

describe('invitation HTTP boundary', () => {
  it('creates an invitation for an instance administrator', async () => {
    const deps = dependencies()
    const response = await handleCreateInvitation(
      post('/api/v1/invitations', {
        email: 'new@example.test',
        instanceRole: 'user',
      }),
      deps,
    )
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ email: 'new@example.test' })
  })

  it('rejects cross-origin requests and non-administrators', async () => {
    const deps = dependencies()
    const crossOrigin = await handleCreateInvitation(
      post('/api/v1/invitations', {}, 'https://attacker.test'),
      deps,
    )
    expect(crossOrigin.status).toBe(403)
    expect(deps.resolveActor).not.toHaveBeenCalled()

    const denied = await handleCreateInvitation(
      post('/api/v1/invitations', {
        email: 'new@example.test',
        instanceRole: 'user',
      }),
      dependencies({
        resolveActor: vi
          .fn()
          .mockResolvedValue({ ...actor, instanceRole: 'user' }),
      }),
    )
    expect(denied.status).toBe(403)
  })

  it('accepts an exact single-use token shape and keeps failures generic', async () => {
    const deps = dependencies()
    const response = await handleAcceptInvitation(
      post('/api/v1/auth/invitations/accept', {
        token: 'a'.repeat(43),
        displayName: 'New User',
        password: 'correct horse battery staple',
        passwordConfirmation: 'correct horse battery staple',
      }),
      deps,
    )
    expect(response.status).toBe(200)
    expect(deps.consume).toHaveBeenCalledWith(
      expect.objectContaining({ rawToken: 'a'.repeat(43) }),
    )

    const failed = await handleAcceptInvitation(
      post('/api/v1/auth/invitations/accept', {
        token: 'short',
        displayName: 'X',
        password: 'short',
        passwordConfirmation: 'short',
      }),
      deps,
    )
    expect(failed.status).toBe(400)
    expect(JSON.stringify(await failed.json())).not.toContain('short')
  })
})
