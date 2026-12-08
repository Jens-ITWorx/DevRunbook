import type { ActorContext, GeneratedRun } from '@devrunbook/application'
import { verifyRunPack, type VerifiedRunPack } from '@devrunbook/artifacts'

import {
  getAuthoritativeCompositionServer,
  type AuthoritativeCompositionServer,
} from './authoritative-compositions'

export interface VerifiedRunPackImport {
  readonly runId: string
  readonly rootDirectory: string
  readonly archiveSha256: string
  readonly manifestDigest: string
  readonly renderDigest: string
  readonly fileCount: number
}

function record(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {}
}

function historicalIdentityMatches(
  verified: VerifiedRunPack,
  run: GeneratedRun,
): boolean {
  const playbook = record(run.snapshots.playbook)
  const repository = record(run.snapshots.repositoryProfile)
  const manifest = verified.manifest.run
  return (
    manifest.id === run.id &&
    manifest.renderDigest === run.renderDigest &&
    manifest.generatedAt === run.generatedAt &&
    manifest.playbookId === playbook.slug &&
    manifest.playbookVersion === playbook.version &&
    manifest.playbookDigest === playbook.digest &&
    (manifest.repositoryProfileDigest ?? null) ===
      (typeof repository.contentDigest === 'string'
        ? repository.contentDigest
        : null)
  )
}

export function createRunPackImportServer(
  runs: Pick<
    AuthoritativeCompositionServer,
    'get'
  > = getAuthoritativeCompositionServer(),
) {
  return {
    async verify(
      actor: ActorContext,
      archive: Uint8Array,
    ): Promise<VerifiedRunPackImport> {
      const verified = verifyRunPack(archive)
      const historicalRun = await runs.get(actor, verified.manifest.run.id)
      if (!historicalIdentityMatches(verified, historicalRun)) {
        throw Object.assign(
          new Error('Run Pack does not match the immutable historical run'),
          { code: 'run_pack_historical_identity_mismatch' },
        )
      }
      return Object.freeze({
        runId: historicalRun.id,
        rootDirectory: verified.rootDirectory,
        archiveSha256: verified.archiveSha256,
        manifestDigest: verified.manifest.manifestDigest,
        renderDigest: verified.manifest.run.renderDigest,
        fileCount: verified.manifest.files.length,
      })
    },
  }
}

export type RunPackImportServer = ReturnType<typeof createRunPackImportServer>

let productionServer: RunPackImportServer | undefined

export function getRunPackImportServer(): RunPackImportServer {
  productionServer ??= createRunPackImportServer()
  return productionServer
}
