import type {
  LifecycleEvidence,
  PrivatePlaybookDraft,
  PrivatePlaybookDraftSummary,
  ValidatedPrivatePlaybookFile,
} from '@devrunbook/application'

export interface PromptLabFileView {
  readonly path: string
  readonly role: ValidatedPrivatePlaybookFile['role']
  readonly mediaType: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly digest: boolean
  readonly exportByDefault: boolean
  readonly encoding: 'utf8' | 'base64'
  readonly content: string
  readonly text: string | null
}

export type PromptLabExampleRender =
  | {
      readonly path: string
      readonly status: 'reproduced'
      readonly renderedPrompt: string
      readonly renderDigest: string
      readonly byteIdenticalRepeat: boolean
    }
  | {
      readonly path: string
      readonly status: 'unavailable'
      readonly message: string
    }

export interface PromptLabEditorModel {
  readonly draft: PrivatePlaybookDraft
  readonly etag: string
  readonly files: readonly PromptLabFileView[]
  readonly manifest: PromptLabFileView | null
  readonly template: PromptLabFileView | null
  readonly examples: readonly PromptLabFileView[]
  readonly evaluations: readonly PromptLabFileView[]
  readonly changelog: PromptLabFileView | null
  readonly canPublish: boolean
  readonly publishBlockers: readonly string[]
  readonly comparison: {
    readonly semanticVersion: string
    readonly changes: readonly {
      readonly area: 'scope' | 'guardrails' | 'validation'
      readonly changed: boolean
      readonly before: string
      readonly after: string
    }[]
  } | null
  readonly qualityEvidence: LifecycleEvidence
  readonly exampleRenders: readonly PromptLabExampleRender[]
}

export function privatePlaybookHref(versionId: string): string {
  return `/prompt-lab/${encodeURIComponent(versionId)}`
}

export function privatePlaybookExportHref(versionId: string): string {
  return `/api/v1/private-playbooks/${encodeURIComponent(versionId)}/export`
}

export function validationIssueHref(
  issuePath: string,
  templatePath: string | null,
): '#manifest-editor' | '#template-editor' {
  return templatePath !== null && issuePath.includes(templatePath)
    ? '#template-editor'
    : '#manifest-editor'
}

export function sortPrivateDrafts(
  drafts: readonly PrivatePlaybookDraftSummary[],
): readonly PrivatePlaybookDraftSummary[] {
  return [...drafts].sort(
    (left, right) =>
      right.updatedAt.localeCompare(left.updatedAt) ||
      left.title.localeCompare(right.title) ||
      left.semanticVersion.localeCompare(right.semanticVersion),
  )
}

function viewFile(file: ValidatedPrivatePlaybookFile): PromptLabFileView {
  let text: string | null = null
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(file.content)
  } catch {
    // Opaque bytes remain base64 so an atomic editor save is byte preserving.
  }
  return {
    path: file.path,
    role: file.role,
    mediaType: file.mediaType,
    sizeBytes: file.sizeBytes,
    sha256: file.sha256,
    digest: file.digest,
    exportByDefault: file.exportByDefault,
    encoding: text === null ? 'base64' : 'utf8',
    content: text ?? encodeBase64(file.content),
    text,
  }
}

const base64Alphabet =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function encodeBase64(bytes: Uint8Array): string {
  let result = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0
    const second = bytes[index + 1] ?? 0
    const third = bytes[index + 2] ?? 0
    const value = (first << 16) | (second << 8) | third
    result += base64Alphabet[(value >> 18) & 63]
    result += base64Alphabet[(value >> 12) & 63]
    result += index + 1 < bytes.length ? base64Alphabet[(value >> 6) & 63] : '='
    result += index + 2 < bytes.length ? base64Alphabet[value & 63] : '='
  }
  return result
}

export function buildPromptLabEditorModel(
  draft: PrivatePlaybookDraft,
  etag: string,
  comparisonDraft?: PrivatePlaybookDraft,
  qualityEvidence?: LifecycleEvidence,
  exampleRenders: readonly PromptLabExampleRender[] = [],
): PromptLabEditorModel {
  const files = draft.files.map(viewFile)
  const changelog =
    files.find((file) => file.role === 'changelog') ??
    files.find((file) => /(?:^|\/)changelog\.md$/iu.test(file.path)) ??
    null
  const blockers: string[] = []
  if (!changelog)
    blockers.push('Add a declared changelog file before publication.')
  if (draft.publishedAt !== null) {
    blockers.push(
      'This version is immutable because it has already been published.',
    )
  }
  return {
    draft,
    etag,
    files,
    manifest: files.find((file) => file.path === 'playbook.yaml') ?? null,
    template:
      files.find((file) => file.role === 'template') ??
      files.find((file) => /\.md$/iu.test(file.path)) ??
      null,
    examples: files.filter((file) => file.role === 'example'),
    evaluations: files.filter((file) => file.role === 'evaluation'),
    changelog,
    canPublish: blockers.length === 0,
    publishBlockers: blockers,
    comparison: comparisonDraft
      ? {
          semanticVersion: comparisonDraft.semanticVersion,
          changes: structuredChanges(comparisonDraft, draft),
        }
      : null,
    qualityEvidence: qualityEvidence ?? {
      schemaAndSemanticValidationPassed: true,
      blockingLintFindingCount: Number.MAX_SAFE_INTEGER,
      humanEditorialReviewCompleted: false,
      limitationsDocumented: false,
      evaluationResults: [],
      currentEvaluationContext: {
        target: {
          id: draft.logicalId,
          version: draft.semanticVersion,
          digest: draft.draftDigest,
        },
        fixture: { id: '', version: '', digest: '', environmentDigest: '' },
      },
      unresolvedSafetyRegression: true,
      realWorldRunCount: 0,
      realWorldFailureCount: 0,
      unaddressedSevereIncidentCount: 0,
    },
    exampleRenders,
  }
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => `${JSON.stringify(key)}:${stable(nested)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function section(draft: PrivatePlaybookDraft, area: string): unknown {
  const root = draft.packageJson as Record<string, unknown>
  const spec =
    root.spec !== null && typeof root.spec === 'object'
      ? (root.spec as Record<string, unknown>)
      : {}
  if (area === 'scope')
    return {
      intent: spec.intent,
      modes: spec.modes,
      autonomy: spec.autonomy,
      compatibility: spec.compatibility,
      workflow: spec.workflow,
    }
  return spec[area]
}

function structuredChanges(
  before: PrivatePlaybookDraft,
  after: PrivatePlaybookDraft,
): PromptLabEditorModel['comparison'] extends infer Comparison
  ? Comparison extends { changes: infer Changes }
    ? Changes
    : never
  : never {
  return (['scope', 'guardrails', 'validation'] as const).map((area) => {
    const left = stable(section(before, area))
    const right = stable(section(after, area))
    return {
      area,
      changed: left !== right,
      before: left,
      after: right,
    }
  })
}
