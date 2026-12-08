export interface PlaybookVersionViewInput {
  readonly version?: unknown
  readonly digest?: unknown
  readonly lifecycle?: unknown
  readonly publishedAt?: unknown
  readonly manifest: unknown
}

export type PlaybookRecommendationState =
  'recommended' | 'draft' | 'deprecated' | 'unavailable'

export interface PlaybookDetailInputViewModel {
  readonly key: string
  readonly label: string
  readonly description: string
  readonly type: string
  readonly required: boolean
  readonly sensitive: boolean
  readonly includeInOutput: boolean
  readonly options: readonly string[]
  readonly defaultValue: string | null
}

export interface PlaybookDetailViewModel {
  readonly identity: {
    readonly id: string
    readonly slug: string
    readonly version: string
    readonly title: string
    readonly summary: string
    readonly category: string
    readonly tags: readonly string[]
    readonly lifecycle: string
    readonly riskTier: string
    readonly type: string
    readonly digest: string
    readonly publishedAt: string | null
    readonly authors: readonly string[]
    readonly license: string | null
  }
  readonly intent: {
    readonly problem: string
    readonly outcome: string
    readonly whenToUse: readonly string[]
    readonly whenNotToUse: readonly string[]
  }
  readonly inputs: readonly PlaybookDetailInputViewModel[]
  readonly modes: {
    readonly supported: readonly string[]
    readonly default: string
  }
  readonly autonomy: {
    readonly min: string
    readonly default: string
    readonly max: string
  }
  readonly compatibility: {
    readonly repositoryRequired: boolean
    readonly languages: readonly string[]
    readonly frameworks: readonly string[]
    readonly packageManagers: readonly string[]
    readonly databases: readonly string[]
    readonly deploymentTypes: readonly string[]
    readonly requiredProfileCapabilities: readonly string[]
    readonly incompatibleConditions: readonly string[]
  }
  readonly workflow: readonly {
    readonly id: string
    readonly title: string
    readonly instruction: string
    readonly required: boolean
    readonly condition: string | null
  }[]
  readonly guardrails: readonly {
    readonly id: string
    readonly severity: string
    readonly text: string
    readonly rationale: string | null
    readonly condition: string | null
  }[]
  readonly validation: {
    readonly commandRoles: readonly string[]
    readonly checks: readonly {
      readonly id: string
      readonly type: string
      readonly description: string
      readonly blocking: boolean
      readonly evidence: string
      readonly condition: string | null
    }[]
  }
  readonly completion: {
    readonly criteria: readonly string[]
  }
  readonly quality: {
    readonly reviewStatus: string
    readonly testedStacks: readonly string[]
    readonly knownLimitations: readonly string[]
    readonly evaluationCaseIds: readonly string[]
  }
  readonly packageFiles: readonly {
    readonly path: string
    readonly role: string
    readonly includedInDigest: boolean
    readonly exportByDefault: boolean
  }[]
  readonly replacement: string | null
  readonly recommendation: {
    readonly state: PlaybookRecommendationState
    readonly isRecommended: boolean
  }
}

type RecordValue = Readonly<Record<string, unknown>>

function record(value: unknown): RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as RecordValue)
    : {}
}

function records(value: unknown): readonly RecordValue[] {
  return Array.isArray(value)
    ? value
        .filter(
          (item) =>
            item !== null && typeof item === 'object' && !Array.isArray(item),
        )
        .map(record)
    : []
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function optionalText(value: unknown): string | null {
  const parsed = text(value)
  return parsed ? parsed : null
}

function texts(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function boolean(value: unknown): boolean {
  return value === true
}

function displayValue(value: unknown): string | null {
  if (value === undefined) return null
  if (value === null) return 'null'
  if (typeof value === 'string') return value
  if (typeof value === 'boolean' || typeof value === 'number') {
    return String(value)
  }
  try {
    return JSON.stringify(value)
  } catch {
    return null
  }
}

function conditionValue(value: unknown): string {
  const displayed = displayValue(value)
  return displayed === null ? 'an unspecified value' : displayed
}

function describeCondition(value: unknown, depth = 0): string | null {
  if (depth > 8) return 'Nested condition'
  const condition = record(value)
  const fact = record(condition.fact)
  const path = text(fact.path)
  const operator = text(fact.operator)
  if (path && operator) {
    return fact.value === undefined
      ? `${path} ${operator}`
      : `${path} ${operator} ${conditionValue(fact.value)}`
  }

  for (const connective of ['all', 'any'] as const) {
    if (!Array.isArray(condition[connective])) continue
    const children = condition[connective]
      .map((item) => describeCondition(item, depth + 1))
      .filter((item): item is string => item !== null)
    if (children.length > 0) return `${connective} (${children.join('; ')})`
  }

  if (condition.not !== undefined) {
    const child = describeCondition(condition.not, depth + 1)
    if (child) return `not (${child})`
  }
  return null
}

function recommendationState(lifecycle: string): PlaybookRecommendationState {
  if (lifecycle === 'draft') return 'draft'
  if (lifecycle === 'deprecated') return 'deprecated'
  if (
    lifecycle === 'reviewed' ||
    lifecycle === 'validated' ||
    lifecycle === 'battle-tested'
  ) {
    return 'recommended'
  }
  return 'unavailable'
}

function publishedAt(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) {
    return value.toISOString()
  }
  return optionalText(value)
}

export function createPlaybookDetailViewModel(
  version: PlaybookVersionViewInput,
): PlaybookDetailViewModel {
  const manifest = record(version.manifest)
  const metadata = record(manifest.metadata)
  const packageDefinition = record(manifest.package)
  const spec = record(manifest.spec)
  const intent = record(spec.intent)
  const autonomy = record(spec.autonomy)
  const compatibility = record(spec.compatibility)
  const validation = record(spec.validation)
  const completion = record(spec.completion)
  const quality = record(manifest.quality)
  const lifecycle = text(version.lifecycle) || text(metadata.lifecycle)
  const state = recommendationState(lifecycle)

  return {
    identity: {
      id: text(metadata.id),
      slug: text(metadata.slug),
      version: text(version.version) || text(metadata.version),
      title: text(metadata.title),
      summary: text(metadata.summary),
      category: text(metadata.category),
      tags: texts(metadata.tags),
      lifecycle,
      riskTier: text(metadata.riskTier),
      type: text(spec.type),
      digest: text(version.digest),
      publishedAt: publishedAt(version.publishedAt),
      authors: records(metadata.authors)
        .map((author) => text(author.name))
        .filter(Boolean),
      license: optionalText(metadata.license),
    },
    intent: {
      problem: text(intent.problem),
      outcome: text(intent.outcome),
      whenToUse: texts(intent.whenToUse),
      whenNotToUse: texts(intent.whenNotToUse),
    },
    inputs: records(spec.inputs).map((input) => ({
      key: text(input.key),
      label: text(input.label),
      description: text(input.description),
      type: text(input.type),
      required: boolean(input.required),
      sensitive: boolean(input.sensitive),
      includeInOutput: boolean(input.includeInOutput),
      options: texts(input.options),
      defaultValue: displayValue(input.default),
    })),
    modes: {
      supported: texts(spec.modes),
      default: text(spec.defaultMode),
    },
    autonomy: {
      min: text(autonomy.min),
      default: text(autonomy.default),
      max: text(autonomy.max),
    },
    compatibility: {
      repositoryRequired: boolean(compatibility.repositoryRequired),
      languages: texts(compatibility.languages),
      frameworks: texts(compatibility.frameworks),
      packageManagers: texts(compatibility.packageManagers),
      databases: texts(compatibility.databases),
      deploymentTypes: texts(compatibility.deploymentTypes),
      requiredProfileCapabilities: texts(
        compatibility.requiredProfileCapabilities,
      ),
      incompatibleConditions: Array.isArray(
        compatibility.incompatibleConditions,
      )
        ? compatibility.incompatibleConditions
            .map((condition) => describeCondition(condition))
            .filter((condition): condition is string => condition !== null)
        : [],
    },
    workflow: records(spec.workflow).map((step) => ({
      id: text(step.id),
      title: text(step.title),
      instruction: text(step.instruction),
      required: boolean(step.required),
      condition: describeCondition(step.when),
    })),
    guardrails: records(spec.guardrails).map((guardrail) => ({
      id: text(guardrail.id),
      severity: text(guardrail.severity),
      text: text(guardrail.text),
      rationale: optionalText(guardrail.rationale),
      condition: describeCondition(guardrail.when),
    })),
    validation: {
      commandRoles: texts(validation.commandRoles),
      checks: records(validation.checks).map((check) => ({
        id: text(check.id),
        type: text(check.type),
        description: text(check.description),
        blocking: boolean(check.blocking),
        evidence: text(check.evidence),
        condition: describeCondition(check.when),
      })),
    },
    completion: {
      criteria: texts(completion.criteria),
    },
    quality: {
      reviewStatus: text(quality.reviewStatus),
      testedStacks: texts(quality.testedStacks),
      knownLimitations: texts(quality.knownLimitations),
      evaluationCaseIds: texts(quality.evaluationCaseIds),
    },
    packageFiles: records(packageDefinition.files).map((file) => ({
      path: text(file.path),
      role: text(file.role),
      includedInDigest: boolean(file.digest),
      exportByDefault: boolean(file.exportByDefault),
    })),
    replacement: optionalText(metadata.replacement),
    recommendation: {
      state,
      isRecommended: state === 'recommended',
    },
  }
}
