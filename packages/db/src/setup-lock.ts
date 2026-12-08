import { sql } from 'drizzle-orm'

/**
 * This query must run inside the same transaction as first-run setup. PostgreSQL
 * releases the advisory lock automatically on commit or rollback.
 */
export const trySetupAdvisoryLockQuery = sql<{ acquired: boolean }>`
  select devrunbook_try_setup_advisory_lock() as acquired
`
