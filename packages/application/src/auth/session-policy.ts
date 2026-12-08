export interface SessionDeadlineInput {
  createdAt: Date
  now: Date
  absoluteExpiresAt?: Date
  idleSeconds?: number
  absoluteSeconds?: number
}

export interface SessionDeadlines {
  idleExpiresAt: Date
  absoluteExpiresAt: Date
}

export function resolveSessionDeadlines({
  createdAt,
  now,
  absoluteExpiresAt,
  idleSeconds = 12 * 60 * 60,
  absoluteSeconds = 30 * 24 * 60 * 60,
}: SessionDeadlineInput): SessionDeadlines {
  const absolute =
    absoluteExpiresAt ?? new Date(createdAt.getTime() + absoluteSeconds * 1_000)
  const proposedIdle = new Date(now.getTime() + idleSeconds * 1_000)
  return {
    idleExpiresAt:
      proposedIdle.getTime() < absolute.getTime() ? proposedIdle : absolute,
    absoluteExpiresAt: absolute,
  }
}

export function isSessionActive(
  now: Date,
  session: SessionDeadlines & { revokedAt?: Date | null },
): boolean {
  return (
    !session.revokedAt &&
    now.getTime() < session.idleExpiresAt.getTime() &&
    now.getTime() < session.absoluteExpiresAt.getTime()
  )
}
