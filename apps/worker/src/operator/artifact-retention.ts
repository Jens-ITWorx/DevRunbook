import { pathToFileURL } from 'node:url'

import { enforceArtifactRetention } from '@devrunbook/application'
import { LocalArtifactStorage } from '@devrunbook/artifacts'
import { parseEnvironment } from '@devrunbook/config'
import { closeDatabase, DrizzleArtifactRetentionStore } from '@devrunbook/db'

export async function runArtifactRetention(
  environment: Record<string, string | undefined> = process.env,
) {
  const config = parseEnvironment(environment)
  const store = new DrizzleArtifactRetentionStore()
  const storage = new LocalArtifactStorage(config.ARTIFACT_ROOT)
  const totals = { scanned: 0, deleted: 0, missing: 0 }
  while (true) {
    const result = await enforceArtifactRetention({
      store,
      storage,
      limit: 500,
    })
    totals.scanned += result.scanned
    totals.deleted += result.deleted
    totals.missing += result.missing
    if (result.scanned < 500) return Object.freeze(totals)
  }
}

const entryPoint = process.argv[1]
if (entryPoint && import.meta.url === pathToFileURL(entryPoint).href) {
  try {
    const result = await runArtifactRetention()
    process.stdout.write(
      `${JSON.stringify({ outcome: 'success', ...result })}\n`,
    )
  } finally {
    await closeDatabase()
  }
}
