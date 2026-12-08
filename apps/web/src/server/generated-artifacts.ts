import {
  downloadGeneratedArtifact,
  exportGeneratedRunArtifact,
  type ActorContext,
  type GeneratedArtifactDownload,
  type RunArtifactRenderer,
  type StoreGeneratedArtifactResult,
  type SynchronousRunArtifactType,
  type GeneratedRun,
} from '@devrunbook/application'
import {
  LocalArtifactStorage,
  createAgentsSuggestion,
  createRunPack,
  createTaskMarkdown,
  type RunPackRunMetadata,
} from '@devrunbook/artifacts'
import {
  DrizzleGeneratedArtifactStore,
  DrizzleGeneratedRunStore,
  DrizzleWorkspaceAuthorizationLookup,
} from '@devrunbook/db'

function requiredPositiveInteger(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined) return fallback
  if (!/^[1-9][0-9]*$/u.test(raw)) {
    throw new Error(`${name} must be a positive integer`)
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${name} must be a safe integer`)
  }
  return value
}

function record(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {}
}

function requiredSnapshotString(
  source: Readonly<Record<string, unknown>>,
  key: string,
): string {
  const value = source[key]
  if (typeof value !== 'string') {
    throw new Error(`Generated run ${key} snapshot is invalid`)
  }
  return value
}

function runPackMetadata(run: GeneratedRun): RunPackRunMetadata {
  const playbook = record(run.snapshots.playbook)
  const repository = record(run.snapshots.repositoryProfile)
  return {
    id: run.id,
    playbookId: requiredSnapshotString(playbook, 'slug'),
    playbookVersion: requiredSnapshotString(playbook, 'version'),
    playbookDigest: requiredSnapshotString(playbook, 'digest'),
    repositoryProfileDigest:
      typeof repository.contentDigest === 'string'
        ? repository.contentDigest
        : null,
    renderDigest: run.renderDigest,
    generatedAt: run.generatedAt,
    platformVersion: '0.1.0',
  }
}

function repositoryProfile(
  run: GeneratedRun,
): Readonly<Record<string, unknown>> {
  const snapshot = record(run.snapshots.repositoryProfile)
  return record(snapshot.profile ?? snapshot)
}

function repositoryContext(run: GeneratedRun): string | undefined {
  const profile = repositoryProfile(run)
  const metadata = record(profile.metadata)
  const spec = record(profile.spec)
  if (Object.keys(spec).length === 0) return undefined
  const paths = record(spec.paths)
  const commands = Array.isArray(spec.commands)
    ? spec.commands.map(record).filter((command) => command.confirmed === true)
    : []
  return `${[
    '# Repository context',
    '',
    `Profile: ${JSON.stringify(typeof metadata.name === 'string' ? metadata.name : 'historical profile')}`,
    '',
    '## Protected paths',
    '',
    ...(Array.isArray(paths.protected) && paths.protected.length > 0
      ? paths.protected.map((path) => `- ${JSON.stringify(path)}`)
      : ['- None declared.']),
    '',
    '## Confirmed commands',
    '',
    ...(commands.length > 0
      ? commands.map(
          (command) =>
            `- ${JSON.stringify(command.role)}: ${JSON.stringify(command.command)} (working directory ${JSON.stringify(command.workingDirectory)})`,
        )
      : ['- None declared.']),
    '',
    '## Repository policies',
    '',
    '```json',
    JSON.stringify(record(spec.policies), null, 2),
    '```',
  ].join('\n')}\n`
}

export function renderAgentsSuggestion(run: GeneratedRun): string {
  const created = createAgentsSuggestion({
    id: run.id,
    renderDigest: run.renderDigest,
    repositoryProfileSnapshot: run.snapshots.repositoryProfile,
  })
  return new TextDecoder().decode(created.content)
}

function safeArtifactSlug(run: GeneratedRun): string {
  const slug = record(run.snapshots.playbook).slug
  const safe =
    typeof slug === 'string'
      ? slug.replace(/[^A-Za-z0-9._-]+/gu, '-').slice(0, 100)
      : ''
  return safe || 'generated-task'
}

export function createGeneratedArtifactServer(
  options: {
    readonly runPackRenderer?: RunArtifactRenderer
  } = {},
) {
  const artifactRoot = process.env.ARTIFACT_ROOT
  if (!artifactRoot) throw new Error('ARTIFACT_ROOT is required')
  const authorization = new DrizzleWorkspaceAuthorizationLookup()
  const metadata = new DrizzleGeneratedArtifactStore()
  const storage = new LocalArtifactStorage(artifactRoot)
  const runs = new DrizzleGeneratedRunStore()
  const maximumArtifactBytes = requiredPositiveInteger(
    'MAX_ARTIFACT_BYTES',
    5_242_880,
  )
  const markdownRenderer: RunArtifactRenderer = {
    async render(run) {
      return {
        content: new TextEncoder().encode(
          createTaskMarkdown(runPackMetadata(run), run.renderedPrompt),
        ),
        filename: `DevRunbook-${safeArtifactSlug(run)}-${run.id.slice(0, 12)}-TASK.md`,
        mediaType: 'text/markdown; charset=utf-8',
      }
    },
  }
  const productionRunPackRenderer: RunArtifactRenderer = {
    async render(run) {
      const context = repositoryContext(run)
      const created = createRunPack({
        slug: safeArtifactSlug(run),
        run: runPackMetadata(run),
        renderedPrompt: run.renderedPrompt,
        ...(context === undefined ? {} : { repositoryContext: context }),
        limits: {
          maxArchiveBytes: maximumArtifactBytes,
          maxExpandedBytes: requiredPositiveInteger(
            'MAX_EXPANDED_ARCHIVE_BYTES',
            52_428_800,
          ),
          maxFiles: requiredPositiveInteger('MAX_ARCHIVE_FILES', 500),
          maxFileBytes: requiredPositiveInteger(
            'MAX_SINGLE_FILE_BYTES',
            5_242_880,
          ),
        },
      })
      return {
        content: created.bytes,
        filename: created.filename,
        mediaType: 'application/zip',
      }
    },
  }
  const agentsSuggestionRenderer: RunArtifactRenderer = {
    async render(run) {
      const created = createAgentsSuggestion({
        id: run.id,
        renderDigest: run.renderDigest,
        repositoryProfileSnapshot: run.snapshots.repositoryProfile,
      })
      return {
        content: created.content,
        filename: created.filename,
        mediaType: 'text/markdown; charset=utf-8',
      }
    },
  }
  const dependencies = {
    authorization,
    metadata,
    storage,
    runs,
    now: () => new Date(),
    maxArtifactBytes: maximumArtifactBytes,
    retentionDays: requiredPositiveInteger('ARTIFACT_RETENTION_DAYS', 90),
    markdownRenderer,
    runPackRenderer: options.runPackRenderer ?? productionRunPackRenderer,
    agentsSuggestionRenderer,
  }

  return {
    create(
      actor: ActorContext,
      runId: string,
      artifactType: SynchronousRunArtifactType,
      idempotencyKey: string,
    ): Promise<StoreGeneratedArtifactResult> {
      return exportGeneratedRunArtifact(dependencies, {
        actor: { userId: actor.userId },
        workspaceId: actor.workspaceId,
        runId,
        artifactType,
        idempotencyKey,
      })
    },

    download(
      actor: ActorContext,
      artifactId: string,
    ): Promise<GeneratedArtifactDownload> {
      return downloadGeneratedArtifact(dependencies, {
        actor: { userId: actor.userId },
        workspaceId: actor.workspaceId,
        artifactId,
      })
    },
  }
}

export type GeneratedArtifactServer = ReturnType<
  typeof createGeneratedArtifactServer
>

let productionServer: GeneratedArtifactServer | undefined

export function getGeneratedArtifactServer(): GeneratedArtifactServer {
  productionServer ??= createGeneratedArtifactServer()
  return productionServer
}
