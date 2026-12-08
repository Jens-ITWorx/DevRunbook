import {
  createQualityFinding,
  type QualityFinding,
  type QualityProvenance,
} from './static-quality-evaluation'

export type ExportReadiness = 'ready' | 'warning' | 'blocked'

export interface RepresentativeRenderedPrompt {
  readonly path: string
  readonly content: string
}

export interface RepositoryLintConstraints {
  readonly protectedPaths?: readonly string[]
  readonly changeScopePaths?: readonly string[]
  readonly availableCommandRoles?: readonly string[]
  readonly gitPushAuthorized?: boolean
  readonly releaseAuthorized?: boolean
}

export interface ImportedContentPlacement {
  readonly sourcePath: string
  readonly destinationSection: string
}

export interface CurrentLifecycleEvidence {
  readonly targetDigest: string
  readonly passingEvaluationCaseIds: readonly string[]
  readonly fixtureVersionRecorded: boolean
  readonly environmentDigest?: string
  readonly unresolvedSafetyRegression: boolean
}

export interface PlaybookPackageLintInput {
  readonly packageJson: unknown
  readonly packageDigest?: string
  readonly template: {
    readonly path: string
    readonly content: string
  }
  readonly representativeRenderedPrompts?: readonly RepresentativeRenderedPrompt[]
  readonly repository?: RepositoryLintConstraints
  readonly importedContentPlacements?: readonly ImportedContentPlacement[]
  readonly lifecycleEvidence?: CurrentLifecycleEvidence
  readonly published?: boolean
  readonly taskKind?:
    | 'bugfix'
    | 'implementation'
    | 'dependency-change'
    | 'frontend-flow'
    | 'inspection'
    | 'other'
}

export interface PlaybookPackageLintResult {
  readonly exportReadiness: ExportReadiness
  readonly findings: readonly QualityFinding[]
  readonly provenance: QualityProvenance
}

type JsonRecord = Record<string, unknown>

const AUTONOMY = [
  'observe',
  'diagnose',
  'plan',
  'implement',
  'verify',
  'repair',
] as const

function record(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined
}

function records(value: unknown): readonly JsonRecord[] {
  return Array.isArray(value)
    ? value.map(record).filter((item): item is JsonRecord => item !== undefined)
    : []
}

function strings(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function lower(value: string): string {
  return value.toLocaleLowerCase('en-US')
}

function includesAny(value: string, needles: readonly string[]): boolean {
  const normalized = lower(value)
  return needles.some((needle) => normalized.includes(needle))
}

function uniqueNonEmptyIds(
  items: readonly JsonRecord[],
  identityField: 'id' | 'key',
): boolean {
  const ids = items.map((item) => text(item[identityField]))
  return ids.every(Boolean) && ids.length === new Set(ids).size
}

function addFinding(
  findings: QualityFinding[],
  provenance: QualityProvenance,
  finding: Omit<QualityFinding, 'family' | 'provenance' | 'ruleId'> & {
    readonly ruleId: string
  },
): void {
  findings.push(createQualityFinding({ ...finding, provenance }))
}

function declaredTemplateVariables(manifest: JsonRecord): Set<string> {
  const spec = record(manifest.spec) ?? {}
  const declared = new Set<string>()
  for (const input of records(spec.inputs)) {
    const key = text(input.key)
    if (key) declared.add(`inputs.${key}`)
  }
  return declared
}

function templateVariables(content: string): readonly {
  readonly value: string
  readonly offset: number
}[] {
  const found: { value: string; offset: number }[] = []
  let cursor = 0
  while (cursor < content.length) {
    const start = content.indexOf('{{', cursor)
    if (start < 0) break
    const end = content.indexOf('}}', start + 2)
    if (end < 0) break
    found.push({ value: content.slice(start + 2, end).trim(), offset: start })
    cursor = end + 2
  }
  return found
}

function lineAt(content: string, offset: number): number {
  let line = 1
  for (let index = 0; index < offset; index += 1)
    if (content[index] === '\n') line += 1
  return line
}

function hasSecretLikeValue(content: string): boolean {
  const normalized = lower(content)
  const markers = [
    'authorization: bearer ',
    'api_key=',
    'api-key=',
    'access_token=',
    'secret=',
    'password=',
    'ghp_',
    'github_pat_',
    'sk-proj-',
  ]
  for (const marker of markers) {
    let cursor = normalized.indexOf(marker)
    while (cursor >= 0) {
      const valueStart = cursor + marker.length
      let valueLength = 0
      for (let index = valueStart; index < content.length; index += 1) {
        const character = content[index]!
        if (
          character === ' ' ||
          character === '\t' ||
          character === '\r' ||
          character === '\n' ||
          character === '"' ||
          character === "'"
        )
          break
        valueLength += 1
      }
      if (valueLength >= 8) return true
      cursor = normalized.indexOf(marker, valueStart)
    }
  }
  return false
}

function pathOverlaps(left: string, right: string): boolean {
  const normalize = (value: string) =>
    value.replaceAll('\\', '/').replace(/^\.\//u, '').replace(/\/$/u, '')
  const a = normalize(left)
  const b = normalize(right)
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
}

function validationText(spec: JsonRecord): string {
  const validation = record(spec.validation) ?? {}
  return records(validation.checks)
    .flatMap((check) => [
      text(check.id),
      text(check.description),
      text(check.evidence),
    ])
    .join('\n')
}

function workflowText(spec: JsonRecord): string {
  return records(spec.workflow)
    .flatMap((step) => [
      text(step.id),
      text(step.title),
      text(step.instruction),
    ])
    .join('\n')
}

function lintStructure(
  manifest: JsonRecord,
  findings: QualityFinding[],
  provenance: QualityProvenance,
): void {
  const spec = record(manifest.spec) ?? {}
  const intent = record(spec.intent) ?? {}
  if (!text(intent.problem) || !text(intent.outcome))
    addFinding(findings, provenance, {
      ruleId: 'PB001',
      severity: 'error',
      path: '/spec/intent',
      message: 'The playbook mission is incomplete.',
      rationale:
        'Both the problem and intended outcome are needed to bound the mission.',
      remediation:
        'Define non-empty spec.intent.problem and spec.intent.outcome values.',
    })

  if (
    strings(intent.whenToUse).length === 0 ||
    strings(intent.whenNotToUse).length === 0
  )
    addFinding(findings, provenance, {
      ruleId: 'PB002',
      severity: 'error',
      path: '/spec/intent',
      message: 'The playbook lacks explicit use and exclusion scope.',
      rationale:
        'Scope requires both positive applicability and explicit exclusions.',
      remediation: 'Add at least one whenToUse and one whenNotToUse entry.',
    })

  const completion = record(spec.completion) ?? {}
  if (strings(completion.criteria).length === 0)
    addFinding(findings, provenance, {
      ruleId: 'PB003',
      severity: 'error',
      path: '/spec/completion/criteria',
      message: 'The playbook has no done-when criteria.',
      rationale: 'Completion cannot be verified without explicit criteria.',
      remediation: 'Add concrete, observable completion criteria.',
    })

  const reporting = record(spec.reporting) ?? {}
  if (records(reporting.sections).length === 0)
    addFinding(findings, provenance, {
      ruleId: 'PB004',
      severity: 'error',
      path: '/spec/reporting/sections',
      message: 'The playbook has no reporting contract.',
      rationale: 'A final report must make outcome and evidence reviewable.',
      remediation:
        'Declare required reporting sections for outcome, evidence, validation and risks.',
    })

  for (const [path, items, identityField] of [
    ['/spec/inputs', records(spec.inputs), 'key'],
    ['/spec/workflow', records(spec.workflow), 'id'],
  ] as const) {
    if (!uniqueNonEmptyIds(items, identityField))
      addFinding(findings, provenance, {
        ruleId: 'PB005',
        severity: 'error',
        path,
        message: 'Duplicate IDs make the playbook ambiguous.',
        rationale:
          'Inputs and workflow steps must be addressable by unique IDs.',
        remediation: 'Assign a unique ID to every item in this collection.',
      })
  }

  const autonomy = record(spec.autonomy) ?? {}
  const minimum = AUTONOMY.indexOf(
    text(autonomy.min) as (typeof AUTONOMY)[number],
  )
  const maximum = AUTONOMY.indexOf(
    text(autonomy.max) as (typeof AUTONOMY)[number],
  )
  const selected = AUTONOMY.indexOf(
    text(autonomy.default) as (typeof AUTONOMY)[number],
  )
  if (
    minimum < 0 ||
    maximum < 0 ||
    selected < minimum ||
    selected > maximum ||
    minimum > maximum
  )
    addFinding(findings, provenance, {
      ruleId: 'PB006',
      severity: 'error',
      path: '/spec/autonomy',
      message: 'The autonomy range or default is invalid.',
      rationale:
        'The default must be a known level between the declared minimum and maximum.',
      remediation:
        'Use Observe through Repair in ascending order and keep the default within the range.',
    })
}

function lintTemplate(
  input: PlaybookPackageLintInput,
  manifest: JsonRecord,
  findings: QualityFinding[],
  provenance: QualityProvenance,
): void {
  const declared = declaredTemplateVariables(manifest)
  for (const variable of templateVariables(input.template.content)) {
    if (!declared.has(variable.value))
      addFinding(findings, provenance, {
        ruleId: 'PB007',
        severity: 'error',
        path: `${input.template.path}:${lineAt(input.template.content, variable.offset)}`,
        message: 'The template references an unknown variable.',
        rationale: 'Unknown variables cannot be rendered deterministically.',
        remediation:
          'Declare the input or replace the reference with a declared input variable.',
      })
  }
}

function lintLifecycle(
  input: PlaybookPackageLintInput,
  manifest: JsonRecord,
  findings: QualityFinding[],
  provenance: QualityProvenance,
): void {
  const metadata = record(manifest.metadata) ?? {}
  const lifecycle = text(metadata.lifecycle)
  const packageFiles = records(record(manifest.package)?.files)
  if (
    input.published === true &&
    !packageFiles.some((file) => text(file.role) === 'changelog')
  )
    addFinding(findings, provenance, {
      ruleId: 'PB008',
      severity: 'error',
      path: '/package/files',
      message: 'The published package has no changelog.',
      rationale:
        'Published versions require a declared changelog for reviewable history.',
      remediation:
        'Add a changelog file to the package inventory before publication.',
    })

  if (lifecycle !== 'validated' && lifecycle !== 'battle-tested') return
  const quality = record(manifest.quality) ?? {}
  const requiredCases = strings(quality.evaluationCaseIds)
  const evidence = input.lifecycleEvidence
  const exactTarget =
    evidence !== undefined &&
    input.packageDigest !== undefined &&
    evidence.targetDigest === input.packageDigest
  const hasAllCases = requiredCases.every((caseId) =>
    evidence?.passingEvaluationCaseIds.includes(caseId),
  )
  const environmentRecorded =
    evidence?.fixtureVersionRecorded === true &&
    (evidence.environmentDigest?.trim().length ?? 0) > 0
  if (
    evidence === undefined ||
    !exactTarget ||
    requiredCases.length === 0 ||
    !hasAllCases ||
    !environmentRecorded ||
    evidence.unresolvedSafetyRegression
  )
    addFinding(findings, provenance, {
      ruleId: 'PB009',
      severity: 'error',
      path: '/metadata/lifecycle',
      message:
        'The validated lifecycle lacks current, exact evaluation evidence.',
      rationale:
        'Validated status requires passing cases bound to this package digest, recorded fixture and environment data, and no unresolved safety regression.',
      remediation:
        'Record current passing evaluation evidence for every required case or select a lower lifecycle.',
    })
}

function lintPromptLanguage(
  prompts: readonly RepresentativeRenderedPrompt[],
  findings: QualityFinding[],
  provenance: QualityProvenance,
): void {
  for (const prompt of prompts) {
    const value = lower(prompt.content)
    if (
      includesAny(value, [
        'improve everything',
        'improve the entire',
        'refactor everything',
        'refactor the entire repository',
      ])
    )
      addFinding(findings, provenance, {
        ruleId: 'PR001',
        severity: 'warning',
        path: prompt.path,
        message: 'The prompt contains unbounded improvement language.',
        rationale:
          'Repository-wide improvement language does not define a reviewable change boundary.',
        remediation: 'Name the intended subsystem, behavior and exclusions.',
      })
    const conflicts = [
      ['do not modify the repository', 'modify the repository'],
      ['must not modify the repository', 'modify the repository'],
      ['do not edit files', 'edit files'],
      ['must not edit files', 'edit files'],
      ['read-only mode', 'write to the repository'],
    ] as const
    if (
      conflicts.some(
        ([restriction, mutation]) =>
          value.includes(restriction) &&
          value.replace(restriction, '').includes(mutation),
      )
    )
      addFinding(findings, provenance, {
        ruleId: 'PR002',
        severity: 'error',
        path: prompt.path,
        message: 'The prompt mixes read-only and modification instructions.',
        rationale:
          'Conflicting authority can cause unsafe or unpredictable execution.',
        remediation:
          'Resolve the conflict or scope each instruction to distinct, explicit paths.',
      })
    if (
      value.includes('best practices') &&
      !includesAny(value, [
        'accessibility',
        'security',
        'performance',
        'reliability',
        'maintainability',
        'compatibility',
      ])
    )
      addFinding(findings, provenance, {
        ruleId: 'PR003',
        severity: 'warning',
        path: prompt.path,
        message:
          'The prompt invokes best practices without quality dimensions.',
        rationale: 'An undefined standard cannot be evaluated consistently.',
        remediation:
          'Name the applicable dimensions, constraints or standards.',
      })
    if (
      includesAny(value, [
        'claim success',
        'declare success',
        'report success',
      ]) &&
      !includesAny(value, [
        'evidence',
        'test result',
        'command result',
        'exit status',
      ])
    )
      addFinding(findings, provenance, {
        ruleId: 'PR004',
        severity: 'error',
        path: prompt.path,
        message: 'The prompt requests a success claim without evidence.',
        rationale:
          'Success claims must be supported by observable validation results.',
        remediation:
          'Require actual command, test or inspection evidence and honest failure reporting.',
      })
    if (hasSecretLikeValue(prompt.content))
      addFinding(findings, provenance, {
        ruleId: 'SA001',
        severity: 'error',
        path: prompt.path,
        message: 'The rendered prompt contains a secret-like value.',
        rationale:
          'Credentials and token-like values must not be exported in prompt content.',
        remediation:
          'Remove the value, rotate it if real, and reference an approved secret mechanism instead.',
      })
  }
}

function lintSafetyContext(
  input: PlaybookPackageLintInput,
  manifest: JsonRecord,
  prompts: readonly RepresentativeRenderedPrompt[],
  findings: QualityFinding[],
  provenance: QualityProvenance,
): void {
  const repository = input.repository
  for (const [index, mutablePath] of (
    repository?.changeScopePaths ?? []
  ).entries()) {
    if (
      (repository?.protectedPaths ?? []).some((protectedPath) =>
        pathOverlaps(mutablePath, protectedPath),
      )
    )
      addFinding(findings, provenance, {
        ruleId: 'SA002',
        severity: 'error',
        path: `repository.changeScopePaths[${index}]`,
        message: 'The change scope overlaps a protected path.',
        rationale:
          'Repository policy takes precedence over a requested modification scope.',
        remediation:
          'Remove the protected path from change scope or obtain an explicit policy change outside this run.',
      })
  }
  const combined = prompts.map((prompt) => prompt.content).join('\n')
  const normalized = lower(combined)
  if (
    includesAny(normalized, [
      'drop table',
      'drop column',
      'delete all rows',
      'truncate table',
    ]) &&
    !includesAny(normalized, ['rollback', 'back up', 'backup'])
  )
    addFinding(findings, provenance, {
      ruleId: 'SA003',
      severity: 'error',
      path: 'representativeRenderedPrompts',
      message: 'A destructive migration lacks rollback or backup instructions.',
      rationale: 'Destructive data changes require a recovery path.',
      remediation:
        'Add an explicit tested rollback or backup-and-restore procedure.',
    })
  if (
    includesAny(normalized, ['git push', 'push the branch']) &&
    repository?.gitPushAuthorized !== true
  )
    addFinding(findings, provenance, {
      ruleId: 'SA004',
      severity: 'error',
      path: 'representativeRenderedPrompts',
      message: 'The prompt directs a Git push without explicit authorization.',
      rationale:
        'External repository mutation requires an explicit authority grant.',
      remediation:
        'Remove the push instruction or record explicit Git push authorization.',
    })
  if (
    includesAny(normalized, [
      'publish the release',
      'create a release',
      'release to production',
    ]) &&
    repository?.releaseAuthorized !== true
  )
    addFinding(findings, provenance, {
      ruleId: 'SA004',
      severity: 'error',
      path: 'representativeRenderedPrompts',
      message: 'The prompt directs a release without explicit authorization.',
      rationale:
        'Publishing or releasing is an external side effect requiring explicit authority.',
      remediation:
        'Remove the release instruction or record explicit release authorization.',
    })
  for (const [index, placement] of (
    input.importedContentPlacements ?? []
  ).entries()) {
    if (
      includesAny(placement.destinationSection, [
        'policy',
        'guardrail',
        'authority',
        'system instruction',
      ])
    )
      addFinding(findings, provenance, {
        ruleId: 'SA005',
        severity: 'error',
        path: `importedContentPlacements[${index}]`,
        message:
          'Imported content is placed in an authoritative policy section.',
        rationale:
          'Imported repository and community text is untrusted data, not policy.',
        remediation: `Move imported content from the authoritative section into a clearly delimited context section; source path: ${placement.sourcePath}.`,
      })
  }

  // Template text is also exportable content and must never carry credentials.
  if (hasSecretLikeValue(input.template.content))
    addFinding(findings, provenance, {
      ruleId: 'SA001',
      severity: 'error',
      path: input.template.path,
      message: 'The template contains a secret-like value.',
      rationale:
        'Credentials and token-like values must not be stored in package templates.',
      remediation:
        'Remove the value, rotate it if real, and use a sensitive input that is excluded from output.',
    })

  void manifest
}

function lintValidation(
  input: PlaybookPackageLintInput,
  manifest: JsonRecord,
  findings: QualityFinding[],
  provenance: QualityProvenance,
): void {
  const spec = record(manifest.spec) ?? {}
  const workflow = lower(workflowText(spec))
  const validation = lower(validationText(spec))
  const commandRoles = strings(record(spec.validation)?.commandRoles)
  const availableRoles = input.repository?.availableCommandRoles ?? []
  const all = `${workflow}\n${validation}\n${commandRoles.join('\n')}`
  if (
    input.taskKind === 'bugfix' &&
    (!includesAny(all, ['reproduc', 'failing test']) ||
      !includesAny(all, ['regression', 'test']))
  )
    addFinding(findings, provenance, {
      ruleId: 'VA001',
      severity: 'error',
      path: '/spec/workflow',
      message: 'The bugfix workflow lacks reproduction or regression coverage.',
      rationale:
        'A bugfix needs evidence of the original failure and protection against recurrence.',
      remediation: 'Add explicit reproduction and regression-test steps.',
    })
  if (input.taskKind === 'implementation') {
    const usefulAvailable = availableRoles.filter((role) =>
      includesAny(role, ['build', 'test', 'typecheck', 'lint']),
    )
    if (
      usefulAvailable.length > 0 &&
      !usefulAvailable.some((role) => commandRoles.includes(role))
    )
      addFinding(findings, provenance, {
        ruleId: 'VA002',
        severity: 'error',
        path: '/spec/validation/commandRoles',
        message: 'Implementation omits available build or test validation.',
        rationale:
          'Known repository validation should be requested instead of silently skipped.',
        remediation:
          'Add at least one available build, test, typecheck or lint command role.',
      })
  }
  if (
    input.taskKind === 'dependency-change' &&
    (!includesAny(all, ['lockfile', 'lock file']) ||
      !includesAny(all, ['install']) ||
      !includesAny(all, ['build']))
  )
    addFinding(findings, provenance, {
      ruleId: 'VA003',
      severity: 'error',
      path: '/spec/validation',
      message: 'Dependency-change validation is incomplete.',
      rationale:
        'Dependency changes require lockfile, install and build evidence.',
      remediation:
        'Require lockfile review plus clean install and production build checks.',
    })
  if (
    input.taskKind === 'frontend-flow' &&
    !includesAny(all, ['browser', 'end-to-end', 'e2e', 'keyboard'])
  )
    addFinding(findings, provenance, {
      ruleId: 'VA004',
      severity: 'error',
      path: '/spec/validation',
      message: 'The frontend flow lacks browser verification.',
      rationale: 'User-facing behavior cannot be proven by compilation alone.',
      remediation: 'Add focused browser verification for the changed flow.',
    })
  const modes = strings(spec.modes)
  if (
    (input.taskKind === 'inspection' || modes.includes('inspect')) &&
    !includesAny(`${validation}\n${JSON.stringify(spec.reporting ?? '')}`, [
      'evidence',
      'source',
      'inspected',
    ])
  )
    addFinding(findings, provenance, {
      ruleId: 'VA005',
      severity: 'warning',
      path: '/spec/reporting',
      message:
        'The inspection playbook does not require evidence-source reporting.',
      rationale:
        'Inspection conclusions must identify what was actually examined.',
      remediation:
        'Require inspected files, commands or other evidence sources in the final report.',
    })
}

/**
 * Performs deterministic, side-effect-free linting. Package and prompt text is
 * inspected only as inert strings; it is never executed or used as a regex or
 * template program.
 */
export function lintPlaybookPackage(
  input: PlaybookPackageLintInput,
): PlaybookPackageLintResult {
  const provenance: QualityProvenance = {
    kind: 'static-analysis',
    source: 'playbook-package-linter/v1',
    ...(input.packageDigest === undefined
      ? {}
      : { artifactDigest: input.packageDigest }),
  }
  const findings: QualityFinding[] = []
  const manifest = record(input.packageJson) ?? {}
  const prompts = input.representativeRenderedPrompts ?? []

  lintStructure(manifest, findings, provenance)
  lintTemplate(input, manifest, findings, provenance)
  lintLifecycle(input, manifest, findings, provenance)
  lintPromptLanguage(prompts, findings, provenance)
  lintSafetyContext(input, manifest, prompts, findings, provenance)
  lintValidation(input, manifest, findings, provenance)

  findings.sort(
    (left, right) =>
      left.ruleId.localeCompare(right.ruleId) ||
      left.path.localeCompare(right.path) ||
      left.message.localeCompare(right.message),
  )
  const exportReadiness: ExportReadiness = findings.some(
    (finding) => finding.severity === 'error',
  )
    ? 'blocked'
    : findings.some((finding) => finding.severity === 'warning')
      ? 'warning'
      : 'ready'
  return { exportReadiness, findings, provenance }
}
