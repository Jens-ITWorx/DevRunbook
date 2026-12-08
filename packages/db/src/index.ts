import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres, { type Sql } from 'postgres'
import * as schema from './schema'

let client: Sql | undefined
let database: PostgresJsDatabase<typeof schema> | undefined

export function getDatabase(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is required')
  client ??= postgres(url, { max: 10, prepare: false })
  database ??= drizzle(client, { schema })
  return database
}

export function getSqlClient(url = process.env.DATABASE_URL) {
  getDatabase(url)
  if (!client) throw new Error('Database client was not initialized')
  return client
}

export async function closeDatabase() {
  await client?.end()
  client = undefined
  database = undefined
}

export * from './schema'
export * from './setup-lock'
export * from './auth/auth-persistence'
export * from './auth/invitation-store'
export * from './auth/personal-data-store'
export * from './auth/session-management-store'
export * from './auth/password-reset/password-reset-store'
export * from './auth/workspace-authorization'
export * from './auth/operations-actor'
export * from './artifacts/generated-artifact-store'
export * from './composition/composition-draft-store'
export * from './composition/composition-source-reader'
export * from './generated-runs/generated-run-store'
export * from './playbooks/playbook-catalog'
export * from './playbooks/playbook-favorite-store'
export * from './playbooks/playbook-collection-store'
export * from './playbooks/built-in-importer'
export * from './playbooks/playbook-package-file-store'
export * from './playbooks/private-playbook-draft-store'
export * from './playbooks/private-playbook-publication-store'
export * from './jobs/postgres-job-store'
export * from './operations/postgres-operations-store'
export * from './operations/postgres-system-status-store'
export * from './operations/product-metric-store'
export * from './integrations/gitea-integration-store'
export * from './repositories/repository-store'
export * from './repositories/repository-snapshot-store'
export * from './repositories/repository-refresh-scheduler'
export * from './repositories/repository-preference-store'
export * from './retention/artifact-retention-store'
export * from './setup/first-run-store'
export * from './setup/instance-status'
