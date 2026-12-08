import type { LintFindingModel } from './composer-model'

export const artifactTypes = [
  'prompt_text',
  'markdown',
  'run_pack_zip',
  'agents_suggestion',
  'support_bundle',
] as const

export type ArtifactType = (typeof artifactTypes)[number]
export type CreatableArtifactType = Extract<
  ArtifactType,
  'markdown' | 'run_pack_zip' | 'agents_suggestion'
>

export interface GeneratedArtifact {
  readonly id: string
  readonly type: ArtifactType
  readonly filename: string
  readonly mediaType: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly createdAt: string
  readonly expiresAt: string | null
}

export interface GeneratedTask {
  readonly id: string
  readonly playbookSlug: string
  readonly playbookVersion: string
  readonly playbookDigest: string
  readonly repositoryName: string | null
  readonly repositoryProfileRevision: number | null
  readonly repositoryProfileDigest: string | null
  readonly workMode: string
  readonly autonomyLevel: string
  readonly renderDigest: string
  readonly generatedAt: string
  readonly renderedPrompt: string
  readonly snapshots: Readonly<Record<string, unknown>>
  readonly lintFindings: readonly LintFindingModel[]
  readonly provenance: readonly unknown[]
  readonly artifacts: readonly GeneratedArtifact[]
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const digestPattern = /^[0-9a-f]{64}$/u

function safeFilename(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 255 &&
    value !== '.' &&
    value !== '..' &&
    !/[\\/\0\r\n]/u.test(value)
  )
}

export function record(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {}
}

export function generatedArtifact(value: unknown): GeneratedArtifact | null {
  const candidate = record(value)
  const type = candidate.type
  if (
    typeof candidate.id !== 'string' ||
    !uuidPattern.test(candidate.id) ||
    typeof type !== 'string' ||
    !artifactTypes.includes(type as ArtifactType) ||
    !safeFilename(candidate.filename) ||
    typeof candidate.mediaType !== 'string' ||
    typeof candidate.sizeBytes !== 'number' ||
    !Number.isSafeInteger(candidate.sizeBytes) ||
    candidate.sizeBytes < 0 ||
    typeof candidate.sha256 !== 'string' ||
    !digestPattern.test(candidate.sha256) ||
    typeof candidate.createdAt !== 'string' ||
    !(candidate.expiresAt === null || typeof candidate.expiresAt === 'string')
  ) {
    return null
  }
  return candidate as unknown as GeneratedArtifact
}

export function generatedTask(value: unknown): GeneratedTask | null {
  if (value === null || typeof value !== 'object') return null
  const candidate = value as Partial<GeneratedTask>
  const artifacts = Array.isArray(candidate.artifacts)
    ? candidate.artifacts.map(generatedArtifact)
    : []
  return typeof candidate.id === 'string' &&
    typeof candidate.renderedPrompt === 'string' &&
    typeof candidate.renderDigest === 'string' &&
    typeof candidate.playbookSlug === 'string' &&
    typeof candidate.playbookVersion === 'string' &&
    typeof candidate.playbookDigest === 'string' &&
    typeof candidate.generatedAt === 'string' &&
    Array.isArray(candidate.lintFindings) &&
    Array.isArray(candidate.provenance) &&
    Array.isArray(candidate.artifacts) &&
    artifacts.every(
      (artifact): artifact is GeneratedArtifact => artifact !== null,
    )
    ? ({ ...candidate, artifacts } as GeneratedTask)
    : null
}

export function artifactLabel(type: ArtifactType): string {
  if (type === 'markdown') return 'Markdown'
  if (type === 'run_pack_zip') return 'Run Pack ZIP'
  if (type === 'agents_suggestion') return 'AGENTS.md recommendation'
  if (type === 'prompt_text') return 'Plain prompt'
  return 'Support bundle'
}

export function formatArtifactSize(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KiB`
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MiB`
}
