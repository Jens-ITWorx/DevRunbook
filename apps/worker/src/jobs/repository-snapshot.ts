import { createHash } from 'node:crypto'

import {
  PermanentJobError,
  TransientJobError,
  type JobHandler,
  type JobJsonValue,
} from '@devrunbook/application'

type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

export type SnapshotCapabilityStatus =
  'supported' | 'unsupported' | 'forbidden' | 'temporarily-unavailable'

export interface SnapshotCapability {
  readonly status: SnapshotCapabilityStatus
  readonly checkedAt: string
  readonly errorCode?: string
}

export interface SnapshotRepositoryRef {
  readonly owner: string
  readonly name: string
}

export interface SnapshotRepositoryMetadata extends SnapshotRepositoryRef {
  readonly id: string
  readonly fullName: string
  readonly defaultBranch: string | null
  readonly archived: boolean
  readonly private: boolean
}

export interface SnapshotTreeEntry {
  readonly path: string
  readonly kind: 'file' | 'directory' | 'other'
  readonly sha: string | null
  readonly size: number | null
}

export interface SnapshotFile {
  readonly path: string
  readonly sha: string | null
  readonly size: number
  readonly bytes: Uint8Array
}

/** Read-only subset of the forge adapter used by repository collection. */
export interface RepositorySnapshotReader {
  getRepository(
    repository: SnapshotRepositoryRef,
  ): Promise<SnapshotRepositoryMetadata>
  getCapabilities(
    repository: SnapshotRepositoryRef,
  ): Promise<Readonly<Record<string, SnapshotCapability>>>
  listTree(
    repository: SnapshotRepositoryRef,
    ref: string,
    page?: number,
  ): Promise<readonly SnapshotTreeEntry[]>
  getFile(
    repository: SnapshotRepositoryRef,
    ref: string,
    path: string,
    sizeLimit: number,
  ): Promise<SnapshotFile>
  getBranches(repository: SnapshotRepositoryRef): Promise<
    readonly {
      readonly name: string
      readonly commitSha: string
      readonly protected: boolean | null
    }[]
  >
  getTags(repository: SnapshotRepositoryRef): Promise<readonly string[]>
  getReleases(repository: SnapshotRepositoryRef): Promise<readonly string[]>
  getGovernanceEvidence(repository: SnapshotRepositoryRef): Promise<unknown>
  getWorkflowEvidence(repository: SnapshotRepositoryRef): Promise<unknown>
}

export interface RepositorySnapshotCompletion {
  readonly snapshotId: string
  readonly profileRevision: {
    readonly id: string
    readonly revisionNumber: number
    readonly contentDigest: string
  } | null
  readonly findingCount: number
}

export interface RepositorySnapshotPersistence {
  resolveCollectionTarget(request: {
    readonly workspaceId: string
    readonly integrationId: string
    readonly repositoryId: string
    readonly syncJobId: string
  }): Promise<{
    readonly snapshotId: string
    readonly owner: string
    readonly name: string
  } | null>
  completeCollection(request: {
    readonly workspaceId: string
    readonly repositoryId: string
    readonly snapshotId: string
    readonly createdBy: string
    readonly capabilities: JsonValue
    readonly evidence: JsonValue
    readonly profile: unknown
    readonly profileRevisionPolicy: 'create-initial-only'
    readonly findings: readonly RepositorySnapshotFinding[]
    readonly capturedAt: Date
  }): Promise<RepositorySnapshotCompletion | null>
  failCollection(request: {
    readonly workspaceId: string
    readonly snapshotId: string
    readonly safeCode: string
  }): Promise<boolean>
  getLastPreflightDigest?(request: {
    readonly workspaceId: string
    readonly repositoryId: string
  }): Promise<string | null>
  cancelUnchangedCollection?(request: {
    readonly workspaceId: string
    readonly snapshotId: string
    readonly preflightDigest: string
  }): Promise<boolean>
}

export interface RepositorySnapshotFinding {
  readonly ruleId: string
  readonly severity: 'info' | 'low' | 'medium' | 'high' | 'critical'
  readonly title: string
  readonly rationale: string
  readonly evidencePointer: string
  readonly recommendedPlaybookSlug?: string | null
}

export interface RepositorySnapshotDependencies {
  readonly createReader: (request: {
    readonly workspaceId: string
    readonly integrationId: string
  }) => Promise<RepositorySnapshotReader>
  readonly persistence: RepositorySnapshotPersistence
  readonly now?: () => Date
  readonly limits?: Partial<RepositorySnapshotLimits>
}

export interface RepositorySnapshotLimits {
  readonly maximumFiles: number
  readonly maximumFileBytes: number
  readonly maximumTotalBytes: number
  readonly maximumTreePages: number
}

const defaultLimits: RepositorySnapshotLimits = Object.freeze({
  maximumFiles: 200,
  maximumFileBytes: 1_048_576,
  maximumTotalBytes: 8_388_608,
  maximumTreePages: 20,
})

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
const safeRepositorySegment = /^[\p{L}\p{N}._-]{1,255}$/u
const sensitivePath =
  /(?:^|\/)(?:\.env(?:\.|$)|\.git(?:\/|$)|\.ssh(?:\/|$)|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|$)|[^/]*\.(?:pem|key|p12|pfx|keystore)|credentials?(?:\.|$)|secrets?(?:\.|$))/iu
const sensitiveText =
  /\b(?:authorization|password|secret|token|accessToken|apiKey)\s*[:=]\s*\S+/iu
const inspectableBasenames = new Set([
  'AGENTS.md',
  'README',
  'README.md',
  'README.txt',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'package-lock.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'pyproject.toml',
  'requirements.txt',
  'poetry.lock',
  'go.mod',
  'Cargo.toml',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'settings.gradle',
  'settings.gradle.kts',
  'Dockerfile',
  'compose.yaml',
  'compose.yml',
  'docker-compose.yaml',
  'docker-compose.yml',
])

interface SnapshotPayload {
  readonly schemaVersion: 1
  readonly workspaceId: string
  readonly repositoryId: string
  readonly integrationId: string
  readonly requestedBy: string
  readonly collectionMode: 'bounded-read-only'
  readonly profileRevisionPolicy: 'create-initial-only'
}

interface CollectedFile {
  readonly path: string
  readonly size: number
  readonly digest: string
  readonly text: string | null
}

export class RepositorySnapshotSourceError extends Error {
  constructor(
    readonly safeCode: string,
    readonly transient: boolean,
  ) {
    super('Repository snapshot source failed')
    this.name = 'RepositorySnapshotSourceError'
  }
}

function objectPayload(payload: JobJsonValue): Record<string, JobJsonValue> {
  if (
    payload === null ||
    Array.isArray(payload) ||
    typeof payload !== 'object'
  ) {
    throw new PermanentJobError(
      'repository_snapshot_payload_invalid',
      'Repository snapshot payload must be a JSON object',
    )
  }
  return payload as Record<string, JobJsonValue>
}

function parsePayload(payload: JobJsonValue): SnapshotPayload {
  const value = objectPayload(payload)
  const allowed = new Set([
    'schemaVersion',
    'workspaceId',
    'repositoryId',
    'integrationId',
    'requestedBy',
    'collectionMode',
    'profileRevisionPolicy',
  ])
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    throw new PermanentJobError(
      'repository_snapshot_payload_invalid',
      'Repository snapshot payload contains unsupported fields',
    )
  }
  for (const key of [
    'repositoryId',
    'integrationId',
    'requestedBy',
    'workspaceId',
  ] as const) {
    if (typeof value[key] !== 'string' || !uuid.test(value[key])) {
      throw new PermanentJobError(
        'repository_snapshot_payload_invalid',
        `Repository snapshot ${key} is invalid`,
      )
    }
  }
  if (
    value.schemaVersion !== 1 ||
    value.collectionMode !== 'bounded-read-only' ||
    value.profileRevisionPolicy !== 'create-initial-only'
  ) {
    throw new PermanentJobError(
      'repository_snapshot_payload_invalid',
      'Repository snapshot protocol fields are invalid',
    )
  }
  return value as unknown as SnapshotPayload
}

function limitsFrom(
  overrides: Partial<RepositorySnapshotLimits> | undefined,
): RepositorySnapshotLimits {
  const result = { ...defaultLimits, ...overrides }
  for (const [name, value] of Object.entries(result)) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new RangeError(`${name} must be a positive safe integer`)
    }
  }
  if (result.maximumTotalBytes < result.maximumFileBytes) {
    throw new RangeError(
      'maximumTotalBytes cannot be less than maximumFileBytes',
    )
  }
  return result
}

function safePath(path: string): boolean {
  if (
    path.length === 0 ||
    path.length > 500 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path
      .split('/')
      .some(
        (part) =>
          part === '' ||
          part === '.' ||
          part === '..' ||
          !safeRepositorySegment.test(part),
      )
  ) {
    return false
  }
  return !sensitivePath.test(path)
}

function inspectable(path: string): boolean {
  if (!safePath(path)) return false
  const basename = path.split('/').at(-1)!
  return (
    inspectableBasenames.has(basename) ||
    /^\.gitea\/(?:workflows|issue_template)\/[^/]+\.(?:ya?ml|md)$/u.test(
      path,
    ) ||
    /^\.github\/(?:workflows|ISSUE_TEMPLATE)\/[^/]+\.(?:ya?ml|md)$/u.test(path)
  )
}

function safeRef(value: string): boolean {
  return (
    value.length <= 200 &&
    !sensitiveText.test(value) &&
    value
      .split('/')
      .every(
        (part) =>
          part !== '' &&
          part !== '.' &&
          part !== '..' &&
          safeRepositorySegment.test(part),
      )
  )
}

function jsonObject(value: unknown): Record<string, unknown> | null {
  if (value === null || Array.isArray(value) || typeof value !== 'object')
    return null
  return value as Record<string, unknown>
}

function packageJson(file: CollectedFile): Record<string, unknown> | null {
  if (!file.path.endsWith('package.json') || file.text === null) return null
  try {
    return jsonObject(JSON.parse(file.text))
  } catch {
    return null
  }
}

function sortedUnique(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right))
}

function fileEvidenceId(path: string): string {
  const candidate = `file:${path}`
  return candidate.length <= 120
    ? candidate
    : `file-sha256:${createHash('sha256').update(path).digest('hex')}`
}

function inferProfile(
  metadata: SnapshotRepositoryMetadata,
  files: readonly CollectedFile[],
  tree: readonly SnapshotTreeEntry[],
  capturedAt: string,
): JsonValue {
  const paths = files.map((file) => file.path)
  const packageManagers = sortedUnique([
    ...(paths.some((path) => path.endsWith('pnpm-lock.yaml')) ? ['pnpm'] : []),
    ...(paths.some((path) => path.endsWith('package-lock.json'))
      ? ['npm']
      : []),
    ...(paths.some((path) => path.endsWith('yarn.lock')) ? ['yarn'] : []),
    ...(paths.some((path) => /(?:^|\/)bun\.lockb?$/u.test(path))
      ? ['bun']
      : []),
    ...(paths.some((path) => path.endsWith('poetry.lock')) ? ['Poetry'] : []),
  ])
  const languages = sortedUnique([
    ...(paths.some((path) => path.endsWith('.ts') || path.endsWith('.tsx'))
      ? ['TypeScript']
      : []),
    ...(paths.some((path) => path.endsWith('.js') || path.endsWith('.jsx'))
      ? ['JavaScript']
      : []),
    ...(paths.some(
      (path) => path.endsWith('.py') || path.endsWith('pyproject.toml'),
    )
      ? ['Python']
      : []),
    ...(paths.some((path) => path.endsWith('go.mod')) ? ['Go'] : []),
    ...(paths.some((path) => path.endsWith('Cargo.toml')) ? ['Rust'] : []),
    ...(paths.some((path) =>
      /(?:pom\.xml|build\.gradle(?:\.kts)?)$/u.test(path),
    )
      ? ['Java']
      : []),
  ])
  const manifests = files
    .map((file) => ({ file, value: packageJson(file) }))
    .filter(
      (
        entry,
      ): entry is { file: CollectedFile; value: Record<string, unknown> } =>
        entry.value !== null,
    )
  const dependencies = new Set<string>()
  for (const { value } of manifests) {
    for (const field of ['dependencies', 'devDependencies']) {
      const section = jsonObject(value[field])
      if (section)
        Object.keys(section).forEach((name) => dependencies.add(name))
    }
  }
  const frameworks = sortedUnique([
    ...(dependencies.has('next') ? ['Next.js'] : []),
    ...(dependencies.has('react') ? ['React'] : []),
    ...(dependencies.has('vue') ? ['Vue'] : []),
    ...(dependencies.has('@angular/core') ? ['Angular'] : []),
    ...(dependencies.has('svelte') ? ['Svelte'] : []),
    ...(dependencies.has('express') ? ['Express'] : []),
    ...(dependencies.has('fastify') ? ['Fastify'] : []),
  ])
  const testFrameworks = sortedUnique([
    ...(dependencies.has('vitest') ? ['Vitest'] : []),
    ...(dependencies.has('jest') ? ['Jest'] : []),
    ...(dependencies.has('@playwright/test') ? ['Playwright'] : []),
    ...(dependencies.has('cypress') ? ['Cypress'] : []),
    ...(paths.some((path) => path.endsWith('pyproject.toml'))
      ? ['pytest']
      : []),
  ])
  const roleByScript: Readonly<Record<string, string>> = {
    build: 'build',
    dev: 'dev-start',
    lint: 'lint',
    test: 'unit-test',
    typecheck: 'typecheck',
    'format:check': 'format-check',
  }
  const commands = manifests.flatMap(({ file, value }) => {
    const scripts = jsonObject(value.scripts)
    if (!scripts) return []
    const prefix = packageManagers.includes('pnpm')
      ? 'pnpm'
      : packageManagers.includes('yarn')
        ? 'yarn'
        : packageManagers.includes('bun')
          ? 'bun run'
          : 'npm run'
    return Object.entries(roleByScript).flatMap(([script, role]) =>
      typeof scripts[script] === 'string'
        ? [
            {
              id: `${role}-${createHash('sha256').update(file.path).digest('hex').slice(0, 8)}`,
              role,
              command: `${prefix} ${script}`,
              workingDirectory: file.path.includes('/')
                ? file.path.slice(0, file.path.lastIndexOf('/'))
                : '.',
              platform: 'any',
              shell: 'auto',
              source: 'manifest',
              confirmed: false,
              safeForAgentSuggestion: false,
              confidence: 'high',
              evidence: [fileEvidenceId(file.path)],
            },
          ]
        : [],
    )
  })
  const directories = tree
    .filter((entry) => entry.kind === 'directory' && safePath(entry.path))
    .map((entry) => entry.path)
  const matchingDirectories = (pattern: RegExp) =>
    sortedUnique(directories.filter((path) => pattern.test(path)))
  const sourceFacts = files.slice(0, 500).map((file) => ({
    path: `/files/${createHash('sha256').update(file.path).digest('hex')}`,
    value: { path: file.path, size: file.size, digest: file.digest },
    source: 'gitea',
    evidence: [fileEvidenceId(file.path)],
    confidence: 'high',
    observedAt: capturedAt,
  }))
  return {
    apiVersion: 'devrunbook.io/v1alpha1',
    kind: 'RepositoryProfile',
    metadata: {
      name: metadata.fullName.slice(0, 120),
      revision: 1,
      source: 'gitea',
      capturedAt,
      sourceReference: `${metadata.owner}/${metadata.name}`.slice(0, 300),
    },
    spec: {
      repositoryType:
        manifests.length > 1 ||
        paths.some((path) => path === 'pnpm-workspace.yaml')
          ? 'monorepo'
          : manifests.length === 1
            ? 'single-app'
            : 'unknown',
      ...(metadata.defaultBranch
        ? { defaultBranch: metadata.defaultBranch }
        : {}),
      stack: {
        languages,
        frameworks,
        packageManagers,
        databases: [],
        deploymentTypes: paths.some((path) => /(?:^|\/)Dockerfile$/u.test(path))
          ? ['container']
          : [],
        testFrameworks,
        ciSystems: paths.some((path) => /^\.gitea\/workflows\//u.test(path))
          ? ['Gitea Actions']
          : [],
      },
      commands: commands.sort((left, right) => left.id.localeCompare(right.id)),
      paths: {
        applicationRoots: matchingDirectories(/^(?:apps?|src)(?:\/|$)/u),
        testRoots: matchingDirectories(
          /(?:^|\/)(?:test|tests|__tests__)(?:\/|$)/u,
        ),
        documentationRoots: matchingDirectories(
          /^(?:docs?|documentation)(?:\/|$)/u,
        ),
        generated: matchingDirectories(
          /(?:^|\/)(?:dist|build|coverage)(?:\/|$)/u,
        ),
        protected: [],
        excluded: [],
        packageRoots: matchingDirectories(/^(?:packages?|modules)(?:\/|$)/u),
      },
      policies: {
        preserveBackwardCompatibility: true,
        newDependencies: 'approval-required',
        gitWrite: 'none',
        migrations: 'plan-only',
        documentationRequired: true,
        networkAccess: 'read-only-approved-hosts',
        productionDataAccess: 'forbidden',
      },
      sourceFacts,
      notes:
        'Deterministically inferred from bounded read-only forge evidence. Commands are unconfirmed prompt text and were not executed.',
    },
  }
}

function findingsFrom(request: {
  readonly files: readonly CollectedFile[]
  readonly metadata: SnapshotRepositoryMetadata
  readonly branches: readonly {
    readonly name: string
    readonly protected: boolean | null
  }[]
  readonly releases: readonly string[]
  readonly limitations: readonly string[]
}): readonly RepositorySnapshotFinding[] {
  const paths = request.files.map((file) => file.path)
  const findings: RepositorySnapshotFinding[] = []
  if (!paths.some((path) => /(?:^|\/)AGENTS\.md$/u.test(path))) {
    findings.push({
      ruleId: 'REPO_NO_AGENTS_INSTRUCTIONS',
      severity: 'medium',
      title: 'No repository AGENTS.md evidence was found',
      rationale:
        'The bounded inspected file set contains no AGENTS.md. This is an evidence limitation, not proof that no nested file exists.',
      evidencePointer: '/files',
      recommendedPlaybookSlug: 'codex-agents-instructions',
    })
  }
  const managers = [
    paths.some((path) => path.endsWith('pnpm-lock.yaml')),
    paths.some((path) => path.endsWith('package-lock.json')),
    paths.some((path) => path.endsWith('yarn.lock')),
    paths.some((path) => /(?:^|\/)bun\.lockb?$/u.test(path)),
  ].filter(Boolean).length
  if (managers > 1) {
    findings.push({
      ruleId: 'REPO_MULTIPLE_PACKAGE_MANAGERS',
      severity: 'medium',
      title: 'Multiple JavaScript package manager lockfiles were observed',
      rationale:
        'Multiple lockfile families can make installation and validation commands ambiguous.',
      evidencePointer: '/files',
    })
  }
  if (
    request.metadata.defaultBranch &&
    request.branches.some(
      (branch) =>
        branch.name === request.metadata.defaultBranch &&
        branch.protected === false,
    )
  ) {
    findings.push({
      ruleId: 'REPO_DEFAULT_BRANCH_UNPROTECTED',
      severity: 'high',
      title: 'The default branch is reported as unprotected',
      rationale:
        'The forge returned explicit evidence that the current default branch is not protected.',
      evidencePointer: '/branches',
      recommendedPlaybookSlug: 'review-branch-protection',
    })
  }
  if (
    request.releases.length === 0 &&
    !request.limitations.includes('releases')
  ) {
    findings.push({
      ruleId: 'REPO_NO_RELEASE_HISTORY',
      severity: 'low',
      title: 'No release history was observed',
      rationale:
        'The forge returned an empty release list for this repository.',
      evidencePointer: '/releases',
    })
  }
  if (request.limitations.length > 0) {
    findings.push({
      ruleId: 'REPO_SNAPSHOT_PARTIAL',
      severity: 'info',
      title: 'Repository evidence collection was partial',
      rationale: `Some read-only evidence was unavailable: ${request.limitations.join(', ')}. Absence findings are suppressed for unavailable capabilities.`,
      evidencePointer: '/limitations',
    })
  }
  return findings.sort((left, right) =>
    `${left.ruleId}\0${left.evidencePointer}`.localeCompare(
      `${right.ruleId}\0${right.evidencePointer}`,
    ),
  )
}

function safeCapabilities(
  value: Readonly<Record<string, SnapshotCapability>>,
): Record<string, JsonValue> {
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, capability]) => [
        name,
        {
          status: capability.status,
          checkedAt: capability.checkedAt,
          ...(capability.errorCode &&
          /^[A-Z][A-Z0-9_]{0,127}$/u.test(capability.errorCode)
            ? { errorCode: capability.errorCode }
            : {}),
        },
      ]),
  )
}

function sourceFailure(error: unknown): RepositorySnapshotSourceError {
  if (error instanceof RepositorySnapshotSourceError) return error
  return new RepositorySnapshotSourceError('REMOTE_UNAVAILABLE', true)
}

async function heartbeatOrThrow(
  heartbeat: () => Promise<boolean>,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || !(await heartbeat())) {
    throw new TransientJobError(
      'repository_snapshot_lease_lost',
      'Repository snapshot lease was lost',
    )
  }
}

async function optionalEvidence<T>(
  name: string,
  capability: SnapshotCapability | undefined,
  read: () => Promise<T>,
  fallback: T,
  limitations: string[],
): Promise<T> {
  if (!capability || capability.status !== 'supported') {
    limitations.push(name)
    return fallback
  }
  try {
    return await read()
  } catch {
    limitations.push(name)
    return fallback
  }
}

export function createRepositorySnapshotJobHandler(
  dependencies: RepositorySnapshotDependencies,
): JobHandler {
  const limits = limitsFrom(dependencies.limits)
  const now = dependencies.now ?? (() => new Date())
  return async (job, context) => {
    if (!job.workspaceId) {
      throw new PermanentJobError(
        'repository_snapshot_workspace_required',
        'Repository snapshot job requires a workspace',
      )
    }
    const payload = parsePayload(job.payload)
    if (payload.workspaceId !== job.workspaceId) {
      throw new PermanentJobError(
        'repository_snapshot_workspace_mismatch',
        'Repository snapshot workspace does not match its job',
      )
    }
    let target: {
      readonly snapshotId: string
      readonly owner: string
      readonly name: string
    } | null = null
    try {
      target = await dependencies.persistence.resolveCollectionTarget({
        workspaceId: job.workspaceId,
        integrationId: payload.integrationId,
        repositoryId: payload.repositoryId,
        syncJobId: job.id,
      })
      if (!target) {
        if (job.attemptCount < job.maxAttempts) {
          throw new TransientJobError(
            'repository_snapshot_target_pending',
            'Repository snapshot target is not visible yet',
          )
        }
        throw new PermanentJobError(
          'repository_snapshot_target_not_found',
          'Repository snapshot target is unavailable for this workspace',
        )
      }
      if (
        !uuid.test(target.snapshotId) ||
        !safeRepositorySegment.test(target.owner) ||
        !safeRepositorySegment.test(target.name)
      ) {
        throw new PermanentJobError(
          'repository_snapshot_target_not_found',
          'Repository snapshot target is unavailable for this workspace',
        )
      }
      const repository = { owner: target.owner, name: target.name }
      const reader = await dependencies.createReader({
        workspaceId: job.workspaceId,
        integrationId: payload.integrationId,
      })
      const metadata = await reader.getRepository(repository)
      if (metadata.owner !== target.owner || metadata.name !== target.name) {
        throw new RepositorySnapshotSourceError('IDENTITY_MISMATCH', false)
      }
      if (!/^\d{1,30}$/u.test(metadata.id)) {
        throw new RepositorySnapshotSourceError('IDENTITY_INVALID', false)
      }
      const capabilities = await reader.getCapabilities(repository)
      await heartbeatOrThrow(context.heartbeat, context.signal)

      const limitations: string[] = []
      const normalizedMetadata: SnapshotRepositoryMetadata = {
        ...metadata,
        fullName: `${metadata.owner}/${metadata.name}`,
        defaultBranch:
          metadata.defaultBranch && safeRef(metadata.defaultBranch)
            ? metadata.defaultBranch
            : null,
      }
      if (metadata.defaultBranch && !normalizedMetadata.defaultBranch) {
        limitations.push('default-branch-redacted')
      }
      const branches = await optionalEvidence(
        'branches',
        capabilities.branches,
        () => reader.getBranches(repository),
        [],
        limitations,
      )
      const tags = await optionalEvidence(
        'tags',
        capabilities.tags,
        () => reader.getTags(repository),
        [],
        limitations,
      )
      const releases = await optionalEvidence(
        'releases',
        capabilities.releases,
        () => reader.getReleases(repository),
        [],
        limitations,
      )
      const governanceAvailable = await optionalEvidence(
        'branch-protection',
        capabilities['branch-protection'],
        async () => {
          await reader.getGovernanceEvidence(repository)
          return true
        },
        false,
        limitations,
      )
      const workflowAvailable = await optionalEvidence(
        'workflows',
        capabilities.workflows,
        async () => {
          await reader.getWorkflowEvidence(repository)
          return true
        },
        false,
        limitations,
      )
      await heartbeatOrThrow(context.heartbeat, context.signal)

      const preflightDigest = createHash('sha256')
        .update(
          JSON.stringify({
            archived: metadata.archived,
            private: metadata.private,
            defaultBranch: normalizedMetadata.defaultBranch,
            defaultBranchCommit:
              branches.find(
                ({ name }) => name === normalizedMetadata.defaultBranch,
              )?.commitSha ?? null,
            tagCount: tags.length,
            releaseCount: releases.length,
            governanceAvailable,
            workflowAvailable,
            capabilities: Object.fromEntries(
              Object.entries(capabilities)
                .sort(([left], [right]) => left.localeCompare(right))
                .map(([name, capability]) => [name, capability.status]),
            ),
          }),
        )
        .digest('hex')
      const previousPreflightDigest =
        await dependencies.persistence.getLastPreflightDigest?.({
          workspaceId: job.workspaceId,
          repositoryId: payload.repositoryId,
        })
      if (
        previousPreflightDigest === preflightDigest &&
        dependencies.persistence.cancelUnchangedCollection
      ) {
        const cancelled =
          await dependencies.persistence.cancelUnchangedCollection({
            workspaceId: job.workspaceId,
            snapshotId: target.snapshotId,
            preflightDigest,
          })
        if (!cancelled) {
          throw new PermanentJobError(
            'repository_snapshot_not_found',
            'Repository snapshot is unavailable for this workspace',
          )
        }
        return {
          status: 'unchanged',
          snapshotId: target.snapshotId,
          findingCount: 0,
          profileRevisionId: null,
          inspectedFiles: 0,
          inspectedBytes: 0,
        }
      }

      const tree: SnapshotTreeEntry[] = []
      if (
        metadata.defaultBranch &&
        capabilities.contents?.status === 'supported'
      ) {
        const seenTreeEntries = new Set<string>()
        for (let page = 1; page <= limits.maximumTreePages; page += 1) {
          const entries = await reader.listTree(
            repository,
            metadata.defaultBranch,
            page,
          )
          if (entries.length === 0) break
          const unseen = entries.filter((entry) => {
            const identity = `${entry.kind}\0${entry.path}`
            if (seenTreeEntries.has(identity)) return false
            seenTreeEntries.add(identity)
            return true
          })
          if (unseen.length === 0) break
          tree.push(...unseen.slice(0, limits.maximumFiles * 4))
          if (tree.length >= limits.maximumFiles * 4) {
            limitations.push('tree-file-count-limit')
            break
          }
        }
      } else {
        limitations.push('contents')
      }
      const candidates = tree
        .filter(
          (entry) =>
            entry.kind === 'file' &&
            inspectable(entry.path) &&
            (entry.size === null || entry.size <= limits.maximumFileBytes),
        )
        .sort((left, right) => left.path.localeCompare(right.path))
        .slice(0, limits.maximumFiles)
      if (candidates.length === limits.maximumFiles) {
        limitations.push('inspected-file-count-limit')
      }
      const files: CollectedFile[] = []
      let totalBytes = 0
      for (const candidate of candidates) {
        if (context.signal.aborted) {
          throw new TransientJobError(
            'repository_snapshot_cancelled',
            'Repository snapshot was interrupted',
          )
        }
        const remaining = limits.maximumTotalBytes - totalBytes
        if (remaining < 1) {
          limitations.push('inspected-byte-limit')
          break
        }
        try {
          const file = await reader.getFile(
            repository,
            metadata.defaultBranch!,
            candidate.path,
            Math.min(limits.maximumFileBytes, remaining),
          )
          if (
            file.path !== candidate.path ||
            file.size !== file.bytes.byteLength
          ) {
            limitations.push('invalid-file-response')
            continue
          }
          totalBytes += file.size
          let text: string | null = null
          try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)
          } catch {
            limitations.push('non-utf8-file')
          }
          files.push({
            path: file.path,
            size: file.size,
            digest: createHash('sha256').update(file.bytes).digest('hex'),
            text,
          })
        } catch {
          limitations.push('file-read')
        }
      }
      const capturedAt = now()
      const normalizedLimitations = sortedUnique(limitations)
      const findings = findingsFrom({
        files,
        metadata: normalizedMetadata,
        branches,
        releases,
        limitations: normalizedLimitations,
      })
      const proposedProfile = inferProfile(
        normalizedMetadata,
        files,
        tree,
        capturedAt.toISOString(),
      )
      const evidence = {
        preflightDigest,
        collectionStatus:
          normalizedLimitations.length === 0 ? 'complete' : 'partial',
        repository: {
          externalId: metadata.id,
          owner: metadata.owner,
          name: metadata.name,
          fullName: `${metadata.owner}/${metadata.name}`,
          defaultBranch: normalizedMetadata.defaultBranch,
          archived: metadata.archived,
          private: metadata.private,
        },
        files: files.map(({ path, size, digest }) => ({ path, size, digest })),
        branches: branches
          .filter(
            ({ name }) => name === metadata.defaultBranch && safeRef(name),
          )
          .map(({ name, commitSha, protected: protectedBranch }) => ({
            name,
            commitDigest: createHash('sha256').update(commitSha).digest('hex'),
            protected: protectedBranch,
          }))
          .sort((left, right) => left.name.localeCompare(right.name)),
        tagCount: tags.length,
        releaseCount: releases.length,
        governanceEvidenceAvailable: governanceAvailable,
        workflowEvidenceAvailable: workflowAvailable,
        limitations: normalizedLimitations,
        limits: {
          maximumFiles: limits.maximumFiles,
          maximumFileBytes: limits.maximumFileBytes,
          maximumTotalBytes: limits.maximumTotalBytes,
          maximumTreePages: limits.maximumTreePages,
        },
        proposedProfile,
      } satisfies JsonValue
      const completed = await dependencies.persistence.completeCollection({
        workspaceId: job.workspaceId,
        repositoryId: payload.repositoryId,
        snapshotId: target.snapshotId,
        createdBy: payload.requestedBy,
        capabilities: safeCapabilities(capabilities),
        evidence,
        profile: proposedProfile,
        profileRevisionPolicy: payload.profileRevisionPolicy,
        findings,
        capturedAt,
      })
      if (!completed) {
        throw new PermanentJobError(
          'repository_snapshot_not_found',
          'Repository snapshot is unavailable for this workspace',
        )
      }
      return {
        status: evidence.collectionStatus,
        snapshotId: target.snapshotId,
        findingCount: completed.findingCount,
        profileRevisionId: completed.profileRevision?.id ?? null,
        inspectedFiles: files.length,
        inspectedBytes: totalBytes,
      }
    } catch (error) {
      if (
        error instanceof PermanentJobError ||
        error instanceof TransientJobError
      )
        throw error
      const failure = sourceFailure(error)
      if (failure.transient && job.attemptCount < job.maxAttempts) {
        throw new TransientJobError(
          `repository_snapshot_${failure.safeCode.toLowerCase()}`,
          'Repository snapshot source is temporarily unavailable',
        )
      }
      if (target) {
        await dependencies.persistence.failCollection({
          workspaceId: job.workspaceId,
          snapshotId: target.snapshotId,
          safeCode: failure.safeCode,
        })
      }
      throw new PermanentJobError(
        `repository_snapshot_${failure.safeCode.toLowerCase()}`,
        'Repository snapshot collection failed',
      )
    }
  }
}
