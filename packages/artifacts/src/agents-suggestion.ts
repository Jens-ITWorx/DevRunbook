export interface AgentsSuggestionRun {
  readonly id: string
  readonly renderDigest: string
  readonly repositoryProfileSnapshot: unknown
}

export interface AgentsSuggestion {
  readonly filename: 'AGENTS.md.suggested'
  readonly content: Uint8Array
}

export class AgentsSuggestionError extends Error {
  readonly code = 'agents_suggestion_profile_unavailable'

  constructor() {
    super(
      'A frozen repository profile is required for an AGENTS.md recommendation',
    )
    this.name = 'AgentsSuggestionError'
  }
}

type JsonRecord = Readonly<Record<string, unknown>>

function record(value: unknown): JsonRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

function safeText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = value
    .normalize('NFC')
    .replace(/\r\n?/gu, '\n')
    .split('')
    .filter((character) => {
      const point = character.codePointAt(0)!
      return !(
        point <= 8 ||
        point === 11 ||
        point === 12 ||
        (point >= 14 && point <= 31) ||
        point === 127 ||
        (point >= 0x202a && point <= 0x202e) ||
        (point >= 0x2066 && point <= 0x2069)
      )
    })
    .join('')
    .trim()
  return normalized.length > 0 ? normalized : null
}

function strings(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const text = safeText(item)
    return text === null ? [] : [text]
  })
}

function indented(value: string): string {
  return value
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n')
}

function profileFromSnapshot(value: unknown): JsonRecord | null {
  const snapshot = record(value)
  const profile = record(snapshot?.profile)
  const metadata = record(profile?.metadata)
  const spec = record(profile?.spec)
  if (
    !snapshot ||
    !profile ||
    !metadata ||
    !spec ||
    safeText(snapshot.contentDigest) === null ||
    safeText(metadata.contentDigest) === null
  ) {
    return null
  }
  return profile
}

function commandSection(spec: JsonRecord): string {
  if (!Array.isArray(spec.commands))
    return 'No confirmed agent-safe commands were captured.'
  const commands = spec.commands.flatMap((candidate) => {
    const command = record(candidate)
    const value = safeText(command?.command)
    if (
      !command ||
      value === null ||
      command.confirmed !== true ||
      command.safeForAgentSuggestion !== true
    ) {
      return []
    }
    const role = safeText(command.role) ?? 'validation'
    const directory = safeText(command.workingDirectory) ?? '.'
    const platform = safeText(command.platform) ?? 'any'
    const shell = safeText(command.shell) ?? 'auto'
    return [
      `- ${role} — working directory: \`${directory.replace(/`/gu, '')}\`; platform: ${platform}; shell: ${shell}\n\n${indented(value)}`,
    ]
  })
  return commands.length > 0
    ? commands.join('\n\n')
    : 'No confirmed agent-safe commands were captured.'
}

function pathSection(spec: JsonRecord): string {
  const paths = record(spec.paths)
  const protectedPaths = strings(paths?.protected)
  const excludedPaths = strings(paths?.excluded)
  const lines = [
    ...protectedPaths.map(
      (path) => `- Protected: \`${path.replace(/`/gu, '')}\``,
    ),
    ...excludedPaths.map(
      (path) => `- Excluded: \`${path.replace(/`/gu, '')}\``,
    ),
  ]
  return lines.length > 0
    ? lines.join('\n')
    : 'No protected or excluded paths were captured.'
}

function policySection(spec: JsonRecord): string {
  const policies = record(spec.policies)
  if (!policies) return 'No durable repository policies were captured.'
  const labels: Readonly<Record<string, string>> = {
    preserveBackwardCompatibility: 'Preserve backward compatibility',
    newDependencies: 'New dependencies',
    gitWrite: 'Git writes',
    migrations: 'Migrations',
    documentationRequired: 'Documentation required',
    networkAccess: 'Network access',
    productionDataAccess: 'Production data access',
  }
  const lines = Object.entries(labels).flatMap(([key, label]) => {
    const value = policies[key]
    if (typeof value !== 'string' && typeof value !== 'boolean') return []
    return [`- ${label}: ${String(value)}`]
  })
  const constraints = strings(policies.environmentConstraints)
  lines.push(
    ...constraints.map((value) => `- Environment constraint: ${value}`),
  )
  return lines.length > 0
    ? lines.join('\n')
    : 'No durable repository policies were captured.'
}

export function createAgentsSuggestion(
  run: AgentsSuggestionRun,
): AgentsSuggestion {
  const profile = profileFromSnapshot(run.repositoryProfileSnapshot)
  if (!profile) throw new AgentsSuggestionError()
  const metadata = record(profile.metadata)!
  const spec = record(profile.spec)!
  const name = safeText(metadata.name) ?? 'repository'
  const revision = Number.isSafeInteger(metadata.revision)
    ? String(metadata.revision)
    : 'unknown'
  const content = [
    '# Suggested repository instructions',
    '',
    '> Review-only export. Inspect and merge these durable rules manually. DevRunbook does not write or overwrite `AGENTS.md`.',
    '',
    '## Scope',
    '',
    `These rules apply at the repository root for ${name}. Profile revision: ${revision}. No global or directory-specific instructions are proposed by this export.`,
    '',
    '## Confirmed commands',
    '',
    commandSection(spec),
    '',
    '## Protected and excluded paths',
    '',
    pathSection(spec),
    '',
    '## Repository policies',
    '',
    policySection(spec),
    '',
    '## Review checklist',
    '',
    '- Confirm each command and working directory still matches the repository.',
    '- Keep secrets, credentials and one-time task requirements out of persistent instructions.',
    '- Place narrower rules in a nested `AGENTS.md` only after reviewing their directory scope.',
    '- Resolve conflicts with existing instruction files before adopting this suggestion.',
    '',
    `Evidence: immutable DevRunbook run \`${run.id.replace(/`/gu, '')}\`, prompt digest \`${run.renderDigest.replace(/`/gu, '')}\`.`,
    '',
  ].join('\n')
  return Object.freeze({
    filename: 'AGENTS.md.suggested',
    content: new TextEncoder().encode(content),
  })
}
