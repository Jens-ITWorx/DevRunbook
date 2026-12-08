import { tryParseEnvironment } from '@devrunbook/config'
import { getSqlClient } from '@devrunbook/db'
import { mkdtemp, rmdir } from 'node:fs/promises'
import path from 'node:path'

export const expectedMigrationCount = 9

interface RuntimeHealthDependencies {
  readonly inspectDatabase: (databaseUrl: string) => Promise<{
    readonly migrationCount: number
    readonly encryptionKeyVersions: readonly string[]
  }>
  readonly verifyArtifactRoot: (artifactRoot: string) => Promise<void>
}

class MigrationInspectionError extends Error {}

const runtimeHealthDependencies: RuntimeHealthDependencies = {
  async inspectDatabase(databaseUrl) {
    const sql = getSqlClient(databaseUrl)
    await sql`select 1 as ready`
    try {
      const [migration] = await sql<{ count: number }[]>`
        select count(*)::int as count from drizzle.__drizzle_migrations
      `
      const keys = await sql<{ keyVersion: string }[]>`
        select distinct key_version as "keyVersion"
        from integration_secrets
        order by key_version
      `
      return {
        migrationCount: migration?.count ?? 0,
        encryptionKeyVersions: keys.map((row) => row.keyVersion),
      }
    } catch {
      throw new MigrationInspectionError()
    }
  },
  verifyArtifactRoot: verifyWritableArtifactRoot,
}

export async function verifyWritableArtifactRoot(artifactRoot: string) {
  const probe = await mkdtemp(path.join(artifactRoot, '.devrunbook-ready-'))
  await rmdir(probe)
}

export type ReadinessResult =
  | { readonly ready: true }
  | {
      readonly ready: false
      readonly reason:
        | 'invalid-configuration'
        | 'database-unavailable'
        | 'migration-incompatible'
        | 'artifact-storage-unavailable'
        | 'encryption-key-unavailable'
    }

export async function readRuntimeReadiness(
  environment: Record<string, string | undefined>,
  dependencies: RuntimeHealthDependencies = runtimeHealthDependencies,
): Promise<ReadinessResult> {
  const configuration = tryParseEnvironment(environment)
  if (!configuration.success) {
    return { ready: false, reason: 'invalid-configuration' }
  }
  let database: Awaited<
    ReturnType<RuntimeHealthDependencies['inspectDatabase']>
  >
  try {
    database = await dependencies.inspectDatabase(
      configuration.data.DATABASE_URL,
    )
  } catch (error) {
    if (error instanceof MigrationInspectionError) {
      return { ready: false, reason: 'migration-incompatible' }
    }
    return { ready: false, reason: 'database-unavailable' }
  }
  if (database.migrationCount !== expectedMigrationCount) {
    return { ready: false, reason: 'migration-incompatible' }
  }
  const configuredKeyVersions = new Set([
    configuration.data.INTEGRATION_ENCRYPTION_KEY_VERSION,
    ...Object.keys(configuration.data.INTEGRATION_ENCRYPTION_OLD_KEYS),
  ])
  if (
    database.encryptionKeyVersions.some(
      (keyVersion) => !configuredKeyVersions.has(keyVersion),
    )
  ) {
    return { ready: false, reason: 'encryption-key-unavailable' }
  }
  try {
    await dependencies.verifyArtifactRoot(configuration.data.ARTIFACT_ROOT)
  } catch {
    return { ready: false, reason: 'artifact-storage-unavailable' }
  }
  return { ready: true }
}
