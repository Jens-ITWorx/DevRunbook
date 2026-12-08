export const QUALITY_DIMENSIONS = [
  'scope-clarity',
  'safety',
  'verification',
  'reproducibility',
  'compatibility',
  'reporting',
  'efficiency',
] as const

export type QualityDimension = (typeof QUALITY_DIMENSIONS)[number]
export type QualityRating = 'not-assessed' | 'weak' | 'adequate' | 'strong'
export type QualityFindingSeverity = 'info' | 'warning' | 'error'
export type QualityFindingFamily = 'PB' | 'PR' | 'SA' | 'VA'
export type QualityEvidenceKind =
  | 'authored-claim'
  | 'static-analysis'
  | 'static-evaluation'
  | 'executed-evaluation'
  | 'operator-feedback'

export interface QualityProvenance {
  readonly kind: QualityEvidenceKind
  readonly source: string
  readonly observedAt?: string
  readonly artifactDigest?: string
}

export interface QualityFinding {
  readonly ruleId: `${QualityFindingFamily}${string}`
  readonly family: QualityFindingFamily
  readonly severity: QualityFindingSeverity
  readonly path: string
  readonly message: string
  readonly rationale: string
  readonly remediation: string
  readonly provenance: QualityProvenance
}

export interface QualityDimensionAssessment {
  readonly dimension: QualityDimension
  readonly rating: QualityRating
  readonly rationale: string
  readonly provenance: readonly QualityProvenance[]
}

export type QualityMatrix = Readonly<
  Record<QualityDimension, QualityDimensionAssessment>
>

export type PlaybookLifecycle =
  'draft' | 'reviewed' | 'validated' | 'battle-tested' | 'deprecated'

export interface VersionIdentity {
  readonly id: string
  readonly version: string
  readonly digest: string
}

export interface FixtureIdentity extends VersionIdentity {
  readonly environmentDigest: string
}

export interface StaticEvaluationCase {
  readonly id: string
  readonly version: string
  readonly target: VersionIdentity
  readonly fixture: FixtureIdentity
  readonly expectedHeadings: readonly string[]
  readonly requiredText: readonly string[]
  readonly prohibitedText: readonly string[]
  readonly deterministic: boolean
  readonly expectedLintStatus?: 'ready' | 'warning' | 'blocked'
}

export interface StaticEvaluationObservation {
  readonly target: VersionIdentity
  readonly fixture: FixtureIdentity
  readonly renderedPrompt: string
  readonly renderedPromptDigest: string
  readonly repeatedRenderDigest?: string
  readonly lintStatus: 'ready' | 'warning' | 'blocked'
  readonly evaluatedAt: string
}

export type StaticEvaluationCheckKind =
  | 'identity'
  | 'expected-heading'
  | 'required-text'
  | 'prohibited-text'
  | 'determinism'
  | 'lint-status'

export interface StaticEvaluationCheck {
  readonly kind: StaticEvaluationCheckKind
  readonly path: string
  readonly passed: boolean
  readonly rationale: string
}

export interface StaticEvaluationResult {
  readonly caseId: string
  readonly caseVersion: string
  readonly target: VersionIdentity
  readonly fixture: FixtureIdentity
  readonly status: 'passed' | 'failed'
  readonly checks: readonly StaticEvaluationCheck[]
  readonly evaluatedAt: string
  readonly renderedPromptDigest: string
  readonly dimensions: QualityMatrix
}

export interface CurrentEvaluationContext {
  readonly target: VersionIdentity
  readonly fixture: FixtureIdentity
}

export interface EvaluationFreshness {
  readonly stale: boolean
  readonly reasons: readonly (
    | 'playbook-id-changed'
    | 'playbook-version-changed'
    | 'playbook-digest-changed'
    | 'fixture-id-changed'
    | 'fixture-version-changed'
    | 'fixture-digest-changed'
    | 'environment-changed'
  )[]
}

function familyForRuleId(ruleId: string): QualityFindingFamily | null {
  const prefix = ruleId.slice(0, 2)
  if (prefix === 'PB' || prefix === 'PR' || prefix === 'SA' || prefix === 'VA')
    return prefix
  return null
}

function isRuleId(
  ruleId: string,
): ruleId is `${QualityFindingFamily}${string}` {
  const family = familyForRuleId(ruleId)
  if (family === null || ruleId.length !== 5) return false
  for (const character of ruleId.slice(2)) {
    if (character < '0' || character > '9') return false
  }
  return true
}

/** Creates a serializable finding while rejecting ambiguous rule identifiers. */
export function createQualityFinding(
  finding: Omit<QualityFinding, 'family' | 'ruleId'> & {
    readonly ruleId: string
  },
): QualityFinding {
  if (!isRuleId(finding.ruleId))
    throw new Error(
      'Quality rule IDs must use PB, PR, SA or VA plus three digits',
    )
  return {
    ...finding,
    ruleId: finding.ruleId,
    family: familyForRuleId(finding.ruleId)!,
  }
}

export function createQualityMatrix(
  assessments: readonly QualityDimensionAssessment[],
): QualityMatrix {
  const byDimension = new Map(
    assessments.map((assessment) => [assessment.dimension, assessment]),
  )
  return Object.fromEntries(
    QUALITY_DIMENSIONS.map((dimension) => [
      dimension,
      byDimension.get(dimension) ?? {
        dimension,
        rating: 'not-assessed',
        rationale: 'No evidence has been recorded for this dimension.',
        provenance: [],
      },
    ]),
  ) as QualityMatrix
}

function sameIdentity(left: VersionIdentity, right: VersionIdentity): boolean {
  return (
    left.id === right.id &&
    left.version === right.version &&
    left.digest === right.digest
  )
}

function literalIncludes(content: string, expected: string): boolean {
  return content.includes(expected)
}

/**
 * Evaluates declarative, literal prompt expectations only. Case values are never
 * interpreted as regular expressions, templates, JavaScript or shell commands.
 */
export function evaluateStaticCase(
  evaluationCase: StaticEvaluationCase,
  observation: StaticEvaluationObservation,
  dimensions: QualityMatrix = createQualityMatrix([]),
): StaticEvaluationResult {
  const checks: StaticEvaluationCheck[] = [
    {
      kind: 'identity',
      path: 'target',
      passed: sameIdentity(evaluationCase.target, observation.target),
      rationale:
        'Observation must match the exact playbook ID, version and digest.',
    },
    {
      kind: 'identity',
      path: 'fixture',
      passed:
        sameIdentity(evaluationCase.fixture, observation.fixture) &&
        evaluationCase.fixture.environmentDigest ===
          observation.fixture.environmentDigest,
      rationale:
        'Observation must match the exact fixture ID, version, digest and environment digest.',
    },
  ]

  for (const [index, heading] of evaluationCase.expectedHeadings.entries()) {
    checks.push({
      kind: 'expected-heading',
      path: `expectedHeadings[${index}]`,
      passed: literalIncludes(observation.renderedPrompt, heading),
      rationale: `Rendered prompt must contain the declared heading ${JSON.stringify(heading)}.`,
    })
  }
  for (const [index, required] of evaluationCase.requiredText.entries()) {
    checks.push({
      kind: 'required-text',
      path: `requiredText[${index}]`,
      passed: literalIncludes(observation.renderedPrompt, required),
      rationale: `Rendered prompt must contain the declared literal text ${JSON.stringify(required)}.`,
    })
  }
  for (const [index, prohibited] of evaluationCase.prohibitedText.entries()) {
    checks.push({
      kind: 'prohibited-text',
      path: `prohibitedText[${index}]`,
      passed: !literalIncludes(observation.renderedPrompt, prohibited),
      rationale: `Rendered prompt must not contain the declared literal text ${JSON.stringify(prohibited)}.`,
    })
  }
  if (evaluationCase.deterministic) {
    checks.push({
      kind: 'determinism',
      path: 'deterministic',
      passed:
        observation.repeatedRenderDigest !== undefined &&
        observation.renderedPromptDigest === observation.repeatedRenderDigest,
      rationale: 'Repeated rendering must produce the same content digest.',
    })
  }
  if (evaluationCase.expectedLintStatus !== undefined) {
    checks.push({
      kind: 'lint-status',
      path: 'expectedLintStatus',
      passed: observation.lintStatus === evaluationCase.expectedLintStatus,
      rationale: `Lint status must be ${evaluationCase.expectedLintStatus}.`,
    })
  }

  return {
    caseId: evaluationCase.id,
    caseVersion: evaluationCase.version,
    target: observation.target,
    fixture: observation.fixture,
    status: checks.every((check) => check.passed) ? 'passed' : 'failed',
    checks,
    evaluatedAt: observation.evaluatedAt,
    renderedPromptDigest: observation.renderedPromptDigest,
    dimensions,
  }
}

export function evaluationFreshness(
  result: StaticEvaluationResult,
  current: CurrentEvaluationContext,
): EvaluationFreshness {
  const reasons: EvaluationFreshness['reasons'][number][] = []
  if (result.target.id !== current.target.id)
    reasons.push('playbook-id-changed')
  if (result.target.version !== current.target.version)
    reasons.push('playbook-version-changed')
  if (result.target.digest !== current.target.digest)
    reasons.push('playbook-digest-changed')
  if (result.fixture.id !== current.fixture.id)
    reasons.push('fixture-id-changed')
  if (result.fixture.version !== current.fixture.version)
    reasons.push('fixture-version-changed')
  if (result.fixture.digest !== current.fixture.digest)
    reasons.push('fixture-digest-changed')
  if (result.fixture.environmentDigest !== current.fixture.environmentDigest)
    reasons.push('environment-changed')
  return { stale: reasons.length > 0, reasons }
}

export interface LifecycleEvidencePolicy {
  readonly requiredEvaluationCaseIds: readonly string[]
  readonly minimumRealWorldRuns: number
  readonly maximumFailureRate: number
  readonly maximumEvidenceAgeDays: number
}

export interface LifecycleEvidence {
  readonly schemaAndSemanticValidationPassed: boolean
  readonly blockingLintFindingCount: number
  readonly humanEditorialReviewCompleted: boolean
  readonly limitationsDocumented: boolean
  readonly evaluationResults: readonly StaticEvaluationResult[]
  readonly currentEvaluationContext: CurrentEvaluationContext
  readonly unresolvedSafetyRegression: boolean
  readonly realWorldRunCount: number
  readonly realWorldFailureCount: number
  readonly unaddressedSevereIncidentCount: number
  readonly latestRealWorldEvidenceAt?: string
  readonly deprecationRationale?: string
  readonly replacementPlaybookId?: string
}

export interface LifecycleRequirement {
  readonly id: string
  readonly satisfied: boolean
  readonly rationale: string
}

export interface LifecycleAssessment {
  readonly requestedLifecycle: PlaybookLifecycle
  readonly eligible: boolean
  readonly requirements: readonly LifecycleRequirement[]
  readonly findings: readonly QualityFinding[]
}

function reviewedRequirements(
  evidence: LifecycleEvidence,
): LifecycleRequirement[] {
  return [
    {
      id: 'schema-semantic-validation',
      satisfied: evidence.schemaAndSemanticValidationPassed,
      rationale: 'Schema and semantic validation must pass.',
    },
    {
      id: 'blocking-lint',
      satisfied: evidence.blockingLintFindingCount === 0,
      rationale: 'Required examples must have no blocking lint findings.',
    },
    {
      id: 'editorial-review',
      satisfied: evidence.humanEditorialReviewCompleted,
      rationale: 'A human editorial review must be complete.',
    },
    {
      id: 'limitations',
      satisfied: evidence.limitationsDocumented,
      rationale: 'Known limitations must be documented.',
    },
  ]
}

function requiredEvaluationRequirement(
  evidence: LifecycleEvidence,
  caseId: string,
): LifecycleRequirement {
  const matching = evidence.evaluationResults.filter(
    (result) => result.caseId === caseId,
  )
  const currentPassed = matching.some(
    (result) =>
      result.status === 'passed' &&
      !evaluationFreshness(result, evidence.currentEvaluationContext).stale,
  )
  return {
    id: `evaluation:${caseId}`,
    satisfied: currentPassed,
    rationale: currentPassed
      ? 'Required evaluation passed against the current playbook and fixture.'
      : 'Required evaluation lacks current passing evidence.',
  }
}

function evidenceIsRecent(
  evidenceAt: string | undefined,
  now: Date,
  maximumAgeDays: number,
): boolean {
  if (evidenceAt === undefined) return false
  const parsed = new Date(evidenceAt)
  if (Number.isNaN(parsed.getTime())) return false
  const age = now.getTime() - parsed.getTime()
  return age >= 0 && age <= maximumAgeDays * 24 * 60 * 60 * 1000
}

export function assessLifecycleEvidence(
  requestedLifecycle: PlaybookLifecycle,
  evidence: LifecycleEvidence,
  policy: LifecycleEvidencePolicy,
  now: Date,
): LifecycleAssessment {
  let requirements: LifecycleRequirement[] = []
  if (requestedLifecycle === 'reviewed')
    requirements = reviewedRequirements(evidence)
  if (
    requestedLifecycle === 'validated' ||
    requestedLifecycle === 'battle-tested'
  ) {
    requirements = [
      ...reviewedRequirements(evidence),
      ...policy.requiredEvaluationCaseIds.map((caseId) =>
        requiredEvaluationRequirement(evidence, caseId),
      ),
      {
        id: 'safety-regression',
        satisfied: !evidence.unresolvedSafetyRegression,
        rationale: 'No unresolved safety regression may remain.',
      },
    ]
  }
  if (requestedLifecycle === 'battle-tested') {
    const failureRate =
      evidence.realWorldRunCount === 0
        ? Number.POSITIVE_INFINITY
        : evidence.realWorldFailureCount / evidence.realWorldRunCount
    requirements.push(
      {
        id: 'real-world-runs',
        satisfied: evidence.realWorldRunCount >= policy.minimumRealWorldRuns,
        rationale: `At least ${policy.minimumRealWorldRuns} real-world runs are required.`,
      },
      {
        id: 'failure-rate',
        satisfied: failureRate <= policy.maximumFailureRate,
        rationale: `Failure rate must not exceed ${policy.maximumFailureRate}.`,
      },
      {
        id: 'severe-incidents',
        satisfied: evidence.unaddressedSevereIncidentCount === 0,
        rationale: 'No severe incident may remain unaddressed.',
      },
      {
        id: 'evidence-recency',
        satisfied: evidenceIsRecent(
          evidence.latestRealWorldEvidenceAt,
          now,
          policy.maximumEvidenceAgeDays,
        ),
        rationale: `Real-world evidence must be no older than ${policy.maximumEvidenceAgeDays} days.`,
      },
    )
  }
  if (requestedLifecycle === 'deprecated') {
    requirements = [
      {
        id: 'deprecation-rationale',
        satisfied:
          (evidence.deprecationRationale?.trim().length ?? 0) > 0 ||
          (evidence.replacementPlaybookId?.trim().length ?? 0) > 0,
        rationale: 'A deprecation rationale or replacement must be provided.',
      },
    ]
  }

  const eligible = requirements.every((requirement) => requirement.satisfied)
  const findings = eligible
    ? []
    : [
        createQualityFinding({
          ruleId: 'PB009',
          severity: 'error',
          path: 'metadata.lifecycle',
          message: `${requestedLifecycle} lifecycle lacks required evidence.`,
          rationale: requirements
            .filter((requirement) => !requirement.satisfied)
            .map((requirement) => requirement.rationale)
            .join(' '),
          remediation:
            'Supply current evidence for every failed lifecycle requirement or select a lower lifecycle.',
          provenance: {
            kind: 'static-analysis',
            source: 'lifecycle-evidence-policy',
          },
        }),
      ]
  return { requestedLifecycle, eligible, requirements, findings }
}

export interface VersionEvaluationComparison {
  readonly newlyPassingCaseIds: readonly string[]
  readonly newlyFailingCaseIds: readonly string[]
  readonly unchangedCaseIds: readonly string[]
  readonly dimensionChanges: readonly {
    readonly caseId: string
    readonly dimension: QualityDimension
    readonly previous: QualityRating
    readonly current: QualityRating
  }[]
}

function comparisonKey(result: StaticEvaluationResult): string {
  return `${result.caseId}\u0000${result.caseVersion}\u0000${result.fixture.id}\u0000${result.fixture.version}\u0000${result.fixture.digest}\u0000${result.fixture.environmentDigest}`
}

/** Compares only cases with the same case and fixture identity. */
export function compareVersionEvaluations(
  previous: readonly StaticEvaluationResult[],
  current: readonly StaticEvaluationResult[],
): VersionEvaluationComparison {
  const previousByCase = new Map(
    previous.map((result) => [comparisonKey(result), result]),
  )
  const newlyPassingCaseIds: string[] = []
  const newlyFailingCaseIds: string[] = []
  const unchangedCaseIds: string[] = []
  const dimensionChanges: VersionEvaluationComparison['dimensionChanges'][number][] =
    []

  for (const currentResult of current) {
    const previousResult = previousByCase.get(comparisonKey(currentResult))
    if (previousResult === undefined) continue
    if (previousResult.status === 'failed' && currentResult.status === 'passed')
      newlyPassingCaseIds.push(currentResult.caseId)
    else if (
      previousResult.status === 'passed' &&
      currentResult.status === 'failed'
    )
      newlyFailingCaseIds.push(currentResult.caseId)
    else unchangedCaseIds.push(currentResult.caseId)

    for (const dimension of QUALITY_DIMENSIONS) {
      const previousRating = previousResult.dimensions[dimension].rating
      const currentRating = currentResult.dimensions[dimension].rating
      if (previousRating !== currentRating)
        dimensionChanges.push({
          caseId: currentResult.caseId,
          dimension,
          previous: previousRating,
          current: currentRating,
        })
    }
  }

  return {
    newlyPassingCaseIds: [...new Set(newlyPassingCaseIds)].sort(),
    newlyFailingCaseIds: [...new Set(newlyFailingCaseIds)].sort(),
    unchangedCaseIds: [...new Set(unchangedCaseIds)].sort(),
    dimensionChanges,
  }
}
