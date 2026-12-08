import { describe, expect, it } from 'vitest'
import { isSessionActive, resolveSessionDeadlines } from './session-policy'

describe('session policy', () => {
  it('uses a 12-hour idle and 30-day absolute deadline', () => {
    const createdAt = new Date('2026-01-01T00:00:00Z')
    const deadlines = resolveSessionDeadlines({ createdAt, now: createdAt })
    expect(deadlines.idleExpiresAt.toISOString()).toBe(
      '2026-01-01T12:00:00.000Z',
    )
    expect(deadlines.absoluteExpiresAt.toISOString()).toBe(
      '2026-01-31T00:00:00.000Z',
    )
    expect(isSessionActive(createdAt, deadlines)).toBe(true)
  })

  it('never refreshes idle expiry beyond absolute expiry', () => {
    const absoluteExpiresAt = new Date('2026-01-02T00:00:00Z')
    const deadlines = resolveSessionDeadlines({
      createdAt: new Date('2026-01-01T00:00:00Z'),
      now: new Date('2026-01-01T23:00:00Z'),
      absoluteExpiresAt,
    })
    expect(deadlines.idleExpiresAt).toEqual(absoluteExpiresAt)
    expect(
      isSessionActive(absoluteExpiresAt, { ...deadlines, revokedAt: null }),
    ).toBe(false)
  })
})
