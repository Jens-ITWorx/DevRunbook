import { describe, expect, it, vi } from 'vitest'

import {
  handleListSessions,
  handleRevokeSession,
  type SessionRouteDependencies,
} from './session-route'

const now = new Date('2026-07-27T12:00:00.000Z')

function dependencies(
  overrides: Partial<SessionRouteDependencies> = {},
): SessionRouteDependencies {
  return {
    publicBaseUrl: 'https://runbook.example.test',
    resolveIdentity: vi.fn().mockResolvedValue({
      userId: '00000000-0000-4000-8000-000000000001',
      sessionId: 'current-session',
    }),
    listActive: vi.fn().mockResolvedValue([
      {
        id: 'current-session',
        createdAt: now,
        lastSeenAt: now,
        idleExpiresAt: new Date('2026-07-28T12:00:00.000Z'),
        absoluteExpiresAt: new Date('2026-08-27T12:00:00.000Z'),
        userAgentSummary: 'Firefox on Linux',
      },
    ]),
    revokeOwned: vi.fn().mockResolvedValue(true),
    ...overrides,
  }
}

describe('session HTTP boundary', () => {
  it('lists only store-provided actor sessions and marks the current one', async () => {
    const deps = dependencies()
    const response = await handleListSessions(
      new Request('http://devrunbook.test/api/v1/auth/sessions'),
      deps,
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([
      expect.objectContaining({
        id: 'current-session',
        current: true,
        userAgentSummary: 'Firefox on Linux',
      }),
    ])
    expect(deps.listActive).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
    )
  })

  it('does not disclose sessions across users', async () => {
    const deps = dependencies({ revokeOwned: vi.fn().mockResolvedValue(false) })
    const response = await handleRevokeSession(
      new Request('https://runbook.example.test/api/v1/auth/sessions/other', {
        method: 'DELETE',
        headers: { origin: 'https://runbook.example.test' },
      }),
      'other',
      deps,
    )

    expect(response.status).toBe(404)
    expect(deps.revokeOwned).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: '00000000-0000-4000-8000-000000000001',
        sessionId: 'other',
      }),
    )
  })

  it('requires authentication for listing and revocation', async () => {
    const deps = dependencies({
      resolveIdentity: vi.fn().mockResolvedValue(null),
    })
    const list = await handleListSessions(
      new Request('http://devrunbook.test/api/v1/auth/sessions'),
      deps,
    )
    const revoke = await handleRevokeSession(
      new Request('https://runbook.example.test/api/v1/auth/sessions/session', {
        method: 'DELETE',
        headers: { origin: 'https://runbook.example.test' },
      }),
      'session',
      deps,
    )

    expect(list.status).toBe(401)
    expect(revoke.status).toBe(401)
    expect(deps.revokeOwned).not.toHaveBeenCalled()
  })

  it('rejects cross-origin revocation before identity resolution', async () => {
    const deps = dependencies()
    const response = await handleRevokeSession(
      new Request('https://runbook.example.test/api/v1/auth/sessions/session', {
        method: 'DELETE',
        headers: { origin: 'https://attacker.example.test' },
      }),
      'session',
      deps,
    )

    expect(response.status).toBe(403)
    expect(deps.resolveIdentity).not.toHaveBeenCalled()
    expect(deps.revokeOwned).not.toHaveBeenCalled()
  })
})
