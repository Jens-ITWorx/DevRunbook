import { lstat, readdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import Ajv2020, {
  type ErrorObject,
  type ValidateFunction,
} from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { parseDocument } from 'yaml'
import evaluationCaseSchema from '../../../schemas/evaluation-case.schema.json'
import playbookSchema from '../../../schemas/playbook.schema.json'
import seedCatalogSchema from '../../../schemas/seed-catalog.schema.json'
import {
  assertJsonValue,
  canonicalJson,
  normalizeText,
  sha256,
  type JsonValue,
} from './canonical'

export const builtInPlaybookCount = 28
export const seedCatalogCount = 72

function resolveDefaultBuiltInContentRoot(): string {
  const configuredRoot = process.env.CONTENT_ROOT
  if (configuredRoot) return path.resolve(configuredRoot, 'playbooks')

  const candidates = [
    path.resolve(process.cwd(), 'content/playbooks'),
    path.resolve(process.cwd(), '../../content/playbooks'),
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!
}

export const defaultBuiltInContentRoot = resolveDefaultBuiltInContentRoot()

function resolveDefaultSeedCatalogPath(): string {
  const configuredRoot = process.env.CONTENT_ROOT
  const candidates = [
    ...(configuredRoot
      ? [path.resolve(configuredRoot, 'catalog/seed-catalog.yaml')]
      : []),
    path.resolve(process.cwd(), 'catalog/seed-catalog.yaml'),
    path.resolve(process.cwd(), '../../catalog/seed-catalog.yaml'),
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!
}

export const defaultSeedCatalogPath = resolveDefaultSeedCatalogPath()
const autonomyLevels = [
  'observe',
  'diagnose',
  'plan',
  'implement',
  'verify',
  'repair',
]
const textRoles = new Set([
  'template',
  'partial',
  'documentation',
  'changelog',
  'example',
  'evaluation',
])
const executableExtensions = new Set([
  '.bat',
  '.cmd',
  '.com',
  '.exe',
  '.js',
  '.mjs',
  '.ps1',
  '.sh',
])
const textExtensions = new Set([
  '.csv',
  '.json',
  '.md',
  '.toml',
  '.tsv',
  '.txt',
  '.xml',
  '.yaml',
  '.yml',
])
const templateMarkerPattern = /\{\{\s*([^{}]+?)\s*\}\}/gu
const templatePathPattern = /^[A-Za-z][A-Za-z0-9_.]*$/u
const semverPattern =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-((?:(?:0|[1-9][0-9]*)|(?:[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*))(?:\.(?:(?:0|[1-9][0-9]*)|(?:[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u

interface PackageFileDeclaration {
  path: string
  role: string
  digest: boolean
  exportByDefault: boolean
}

interface PlaybookManifest extends Record<string, JsonValue> {
  apiVersion: string
  kind: string
  metadata: Record<string, JsonValue>
  package: Record<string, JsonValue>
  spec: Record<string, JsonValue>
  quality: Record<string, JsonValue>
}

export interface ImportedPackageFile extends PackageFileDeclaration {
  sizeBytes: number
  sha256: string
  content: string | Uint8Array
}

/**
 * A transport-neutral package file. Callers must supply the role asserted by
 * the package inventory; the canonical manifest uses the reserved
 * `manifest` role.
 */
export interface PlaybookPackageFileRecord {
  readonly path: string
  readonly role: string
  readonly content: string | Uint8Array
}

/** Raw archive entries whose roles are derived from the validated manifest. */
export interface PlaybookPackageArchiveFileRecord {
  readonly path: string
  readonly content: string | Uint8Array
}

export const playbookPackageValidationLimits = Object.freeze({
  maxFiles: 201,
  maxFileBytes: 1024 * 1024,
  maxTotalBytes: 10 * 1024 * 1024,
})

export interface PlaybookSearchProjection {
  title: string
  summary: string
  category: string
  tags: string[]
  problem: string
  outcome: string
  stacks: string[]
  searchText: string
}

export interface ImportedPlaybookRecord {
  logicalId: string
  slug: string
  namespace: 'builtin'
  sourceType: 'built_in'
  semanticVersion: string
  lifecycle: string
  packageApiVersion: string
  title: string
  summary: string
  category: string
  riskTier: string
  packageJson: PlaybookManifest
  templateText: string
  contentDigest: string
  searchProjection: PlaybookSearchProjection
  files: ImportedPackageFile[]
}

export interface ImportedPlaybookSummary {
  slug: string
  title: string
  version: string
  lifecycle: string
  category: string
  riskTier: string
  summary: string
  digest: string
}

export interface ContentValidationIssue {
  readonly path: string
  readonly code: string
  readonly message: string
  readonly remediation: string
}

type ContentValidationIssueInput = string | ContentValidationIssue

function inferIssuePath(message: string): string {
  const fileMatch = /^([A-Za-z0-9._/-]+\.[A-Za-z0-9]+)(?:\s|$)/u.exec(message)
  if (fileMatch) return fileMatch[1]!
  const fieldMatch =
    /^(metadata|package|quality|spec)(?:\.([A-Za-z0-9.[\]]+))?/u.exec(message)
  if (fieldMatch) {
    return `/${[fieldMatch[1], ...(fieldMatch[2]?.split('.') ?? [])].join('/')}`
  }
  const inputMatch =
    /(?:input|default for|input reference) ([A-Za-z][A-Za-z0-9]*)/u.exec(
      message,
    )
  if (inputMatch) return `/spec/inputs/${inputMatch[1]}`
  if (message.startsWith('main template')) return '/spec/template/main'
  if (message.startsWith('partial ')) return '/spec/template/partials'
  if (message.startsWith('template ')) return '/spec/template'
  if (message.startsWith('condition ')) return '/spec'
  if (message.startsWith('operator ')) return '/spec'
  if (message.startsWith('published package')) return '/metadata/lifecycle'
  if (message.startsWith('validated lifecycle')) return '/quality'
  return '/'
}

function normalizeIssue(
  issue: ContentValidationIssueInput,
): ContentValidationIssue {
  if (typeof issue !== 'string') return issue
  const pathMatch = /^(\/\S*)\s+(.+)$/u.exec(issue)
  return {
    path: pathMatch?.[1] ?? inferIssuePath(issue),
    code: 'content_validation_failed',
    message: pathMatch?.[2] ?? issue,
    remediation:
      'Correct the declared value or file at this path so it satisfies the package contract, then validate the package again.',
  }
}

export class ContentValidationError extends Error {
  readonly issues: readonly ContentValidationIssue[]

  constructor(message: string, issues: readonly ContentValidationIssueInput[]) {
    const normalizedIssues = issues.map(normalizeIssue)
    super(
      `${message}:\n${normalizedIssues
        .map(
          (issue) =>
            `- ${issue.path === '/' ? '' : `${issue.path} `}${issue.message}`,
        )
        .join('\n')}`,
    )
    this.name = 'ContentValidationError'
    this.issues = normalizedIssues
  }
}

function normalizePackageText(bytes: Uint8Array, relativePath: string): string {
  try {
    return normalizeText(bytes, relativePath)
  } catch (error) {
    throw new ContentValidationError('Invalid package text', [
      {
        path: relativePath,
        code: 'invalid_utf8',
        message: error instanceof Error ? error.message : String(error),
        remediation:
          'Encode declared text files as valid UTF-8 and import the package again.',
      },
    ])
  }
}

function record(
  value: JsonValue | undefined,
  label: string,
): Record<string, JsonValue> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ContentValidationError('Invalid playbook package', [
      `${label} must be an object`,
    ])
  }
  return value
}

function array(value: JsonValue | undefined, label: string): JsonValue[] {
  if (!Array.isArray(value)) {
    throw new ContentValidationError('Invalid playbook package', [
      `${label} must be an array`,
    ])
  }
  return value
}

function string(value: JsonValue | undefined, label: string): string {
  if (typeof value !== 'string') {
    throw new ContentValidationError('Invalid playbook package', [
      `${label} must be a string`,
    ])
  }
  return value
}

function formatSchemaIssue(issue: ErrorObject): string {
  return `${issue.instancePath || '/'} ${issue.message ?? 'is invalid'}`
}

async function compileSchema(parsed: object): Promise<ValidateFunction> {
  const ajv = new Ajv2020({ allErrors: true, strict: true })
  addFormats(ajv)
  return ajv.compile(parsed)
}

let manifestValidator: Promise<ValidateFunction> | undefined
let evaluationValidator: Promise<ValidateFunction> | undefined
let seedCatalogValidator: Promise<ValidateFunction> | undefined

function getManifestValidator(): Promise<ValidateFunction> {
  return (manifestValidator ??= compileSchema(playbookSchema))
}

function getEvaluationValidator(): Promise<ValidateFunction> {
  return (evaluationValidator ??= compileSchema(evaluationCaseSchema))
}

function getSeedCatalogValidator(): Promise<ValidateFunction> {
  return (seedCatalogValidator ??= compileSchema(seedCatalogSchema))
}

function parseSafeYaml(source: string, label: string): JsonValue {
  const document = parseDocument(source, {
    schema: 'core',
    strict: true,
    uniqueKeys: true,
  })
  if (document.errors.length > 0 || document.warnings.length > 0) {
    throw new ContentValidationError(
      `Cannot parse ${label}`,
      [...document.errors, ...document.warnings].map((error) => ({
        path: label,
        code: 'yaml_parse_error',
        message: error.message,
        remediation:
          'Correct the YAML syntax, remove duplicate keys or custom tags, and validate the file again.',
      })),
    )
  }
  let value: unknown
  try {
    value = document.toJS({ maxAliasCount: 0 })
    assertJsonValue(value, label)
  } catch (error) {
    throw new ContentValidationError(`Cannot parse ${label}`, [
      {
        path: label,
        code: 'yaml_value_invalid',
        message: error instanceof Error ? error.message : String(error),
        remediation:
          'Use only finite JSON-compatible YAML values and valid Unicode text.',
      },
    ])
  }
  return value
}

function typeMatches(value: JsonValue, type: string): boolean {
  if (['string', 'multiline', 'path', 'command', 'enum'].includes(type)) {
    return typeof value === 'string'
  }
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'integer')
    return typeof value === 'number' && Number.isInteger(value)
  if (['string-list', 'multiselect'].includes(type)) {
    return (
      Array.isArray(value) && value.every((item) => typeof item === 'string')
    )
  }
  if (type === 'key-value-list') {
    return (
      Array.isArray(value) &&
      value.every(
        (item) =>
          item !== null && typeof item === 'object' && !Array.isArray(item),
      )
    )
  }
  return true
}

function collectConditions(
  value: JsonValue,
  conditions: Record<string, JsonValue>[],
): void {
  if (Array.isArray(value)) {
    value.forEach((item) => collectConditions(item, conditions))
  } else if (value && typeof value === 'object') {
    if (['fact', 'all', 'any', 'not'].some((key) => key in value))
      conditions.push(value)
    Object.values(value).forEach((item) => collectConditions(item, conditions))
  }
}

function conditionDepth(condition: Record<string, JsonValue>): number {
  if ('fact' in condition) return 1
  if ('not' in condition)
    return 1 + conditionDepth(record(condition.not, 'condition.not'))
  const children = array(condition.all ?? condition.any, 'condition children')
  return (
    1 +
    Math.max(
      ...children.map((child) =>
        conditionDepth(record(child, 'condition child')),
      ),
    )
  )
}

function duplicateValues(items: JsonValue[], key: string): string[] {
  const values = items.map((item, index) =>
    string(record(item, `item ${index}`)[key], key),
  )
  return values.filter((value, index) => values.indexOf(value) !== index)
}

function validateManifestSemantics(
  manifest: PlaybookManifest,
  template: string,
): string[] {
  const issues: string[] = []
  const metadata = record(manifest.metadata, 'metadata')
  const spec = record(manifest.spec, 'spec')
  const quality = record(manifest.quality, 'quality')
  const inputs = array(spec.inputs, 'spec.inputs')
  const inputMap = new Map(
    inputs.map((item, index) => {
      const input = record(item, `spec.inputs[${index}]`)
      return [string(input.key, `spec.inputs[${index}].key`), input] as const
    }),
  )

  if (!semverPattern.test(string(metadata.version, 'metadata.version'))) {
    issues.push('metadata.version is not valid Semantic Versioning')
  }

  const modes = array(spec.modes, 'spec.modes')
  if (!modes.includes(spec.defaultMode ?? null))
    issues.push('spec.defaultMode is not present in spec.modes')

  const autonomy = record(spec.autonomy, 'spec.autonomy')
  const min = autonomyLevels.indexOf(string(autonomy.min, 'spec.autonomy.min'))
  const max = autonomyLevels.indexOf(string(autonomy.max, 'spec.autonomy.max'))
  const defaultLevel = autonomyLevels.indexOf(
    string(autonomy.default, 'spec.autonomy.default'),
  )
  if (min > max || defaultLevel < min || defaultLevel > max) {
    issues.push('spec.autonomy has an invalid range or default')
  }

  for (const [field, key] of [
    ['inputs', 'key'],
    ['guardrails', 'id'],
    ['workflow', 'id'],
  ] as const) {
    const duplicates = duplicateValues(array(spec[field], `spec.${field}`), key)
    if (duplicates.length > 0)
      issues.push(
        `spec.${field} has duplicate identifiers: ${duplicates.join(', ')}`,
      )
  }
  const validation = record(spec.validation, 'spec.validation')
  const reporting = record(spec.reporting, 'spec.reporting')
  for (const [label, items] of [
    [
      'spec.validation.checks',
      array(validation.checks, 'spec.validation.checks'),
    ],
    [
      'spec.reporting.sections',
      array(reporting.sections, 'spec.reporting.sections'),
    ],
  ] as const) {
    const duplicates = duplicateValues(items, 'id')
    if (duplicates.length > 0)
      issues.push(
        `${label} has duplicate identifiers: ${duplicates.join(', ')}`,
      )
  }

  for (const [key, input] of inputMap) {
    const type = string(input.type, `input ${key}.type`)
    if (input.sensitive === true && input.includeInOutput === true) {
      issues.push(`sensitive input ${key} cannot be included in output`)
    }
    const options = input.options
    if (
      ['enum', 'multiselect'].includes(type) &&
      (!Array.isArray(options) || options.length === 0)
    ) {
      issues.push(`${type} input ${key} requires options`)
    }
    if ('default' in input && !typeMatches(input.default!, type)) {
      issues.push(`default for ${key} does not match ${type}`)
    }
    if (
      type === 'enum' &&
      'default' in input &&
      Array.isArray(options) &&
      !options.includes(input.default!)
    ) {
      issues.push(`enum default for ${key} is not in options`)
    }
    if (
      type === 'multiselect' &&
      Array.isArray(input.default) &&
      Array.isArray(options) &&
      input.default.some((item) => !options.includes(item))
    ) {
      issues.push(`multiselect default for ${key} is not a subset of options`)
    }
    if (
      typeof input.minLength === 'number' &&
      typeof input.maxLength === 'number' &&
      input.minLength > input.maxLength
    ) {
      issues.push(`input ${key} minLength exceeds maxLength`)
    }
  }

  const conditions: Record<string, JsonValue>[] = []
  collectConditions(manifest, conditions)
  if (conditions.length > 100)
    issues.push('package contains more than 100 condition nodes')
  for (const condition of conditions) {
    if (conditionDepth(condition) > 12)
      issues.push('condition nesting exceeds 12')
    if ('fact' in condition) {
      const fact = record(condition.fact, 'condition.fact')
      const factPath = string(fact.path, 'condition.fact.path')
      const operator = string(fact.operator, 'condition.fact.operator')
      if (
        factPath.startsWith('inputs.') &&
        !inputMap.has(factPath.split('.')[1]!)
      ) {
        issues.push(
          `condition references undeclared input ${factPath.split('.')[1]}`,
        )
      }
      if (['exists', 'truthy', 'falsy'].includes(operator) && 'value' in fact) {
        issues.push(`operator ${operator} must not provide value`)
      }
      if (
        !['exists', 'truthy', 'falsy'].includes(operator) &&
        !('value' in fact)
      ) {
        issues.push(`operator ${operator} requires value`)
      }
    }
  }

  for (const match of template.matchAll(templateMarkerPattern)) {
    const expression = match[1]!.trim()
    if (/^\/(?:if|each)$/u.test(expression)) continue
    const block = /^#(?:if|each)\s+(.+)$/u.exec(expression)
    const reference = (block?.[1] ?? expression).trim()
    if (!templatePathPattern.test(reference)) {
      issues.push(`template uses unsupported expression ${expression}`)
      continue
    }
    const [root, key] = reference.split('.', 2)
    if (
      !['repository', 'platform', 'autonomy', 'inputs', 'composition'].includes(
        root!,
      )
    ) {
      issues.push(`template uses disallowed root ${root}`)
    } else if (root === 'inputs' && (!key || !inputMap.has(key))) {
      issues.push(`template references undeclared input ${key ?? ''}`)
    }
  }

  if (
    ['validated', 'battle-tested'].includes(
      string(metadata.lifecycle, 'metadata.lifecycle'),
    ) &&
    quality.reviewStatus !== 'evaluation-backed'
  ) {
    issues.push('validated lifecycle requires evaluation-backed review status')
  }
  if (
    ['validated', 'battle-tested'].includes(
      string(metadata.lifecycle, 'metadata.lifecycle'),
    ) &&
    array(quality.evaluationCaseIds, 'quality.evaluationCaseIds').length === 0
  ) {
    issues.push('validated lifecycle requires evaluation cases')
  }
  return issues
}

async function walkPackageFiles(packageRoot: string): Promise<string[]> {
  const result: string[] = []
  async function walk(relativeDirectory: string): Promise<void> {
    const absoluteDirectory = path.join(
      packageRoot,
      ...relativeDirectory.split('/').filter(Boolean),
    )
    for (const entry of await readdir(absoluteDirectory, {
      withFileTypes: true,
    })) {
      const relative = relativeDirectory
        ? `${relativeDirectory}/${entry.name}`
        : entry.name
      const absolute = path.join(packageRoot, ...relative.split('/'))
      const stats = await lstat(absolute)
      if (stats.isSymbolicLink()) {
        throw new ContentValidationError('Unsafe package inventory', [
          `${relative} is a symbolic link`,
        ])
      }
      if (stats.isDirectory()) await walk(relative)
      else if (stats.isFile()) result.push(relative)
      else
        throw new ContentValidationError('Unsafe package inventory', [
          `${relative} is not a regular file`,
        ])
    }
  }
  await walk('')
  return result.sort((left, right) =>
    Buffer.compare(Buffer.from(left), Buffer.from(right)),
  )
}

async function readRegularFile(
  filePath: string,
  relativePath: string,
): Promise<Uint8Array> {
  const stats = await lstat(filePath)
  if (!stats.isFile() || stats.isSymbolicLink()) {
    throw new ContentValidationError('Unsafe package inventory', [
      `${relativePath} is not a regular non-symlink file`,
    ])
  }
  if (stats.nlink > 1) {
    throw new ContentValidationError('Unsafe package inventory', [
      `${relativePath} is a hard link`,
    ])
  }
  if ((stats.mode & 0o111) !== 0) {
    throw new ContentValidationError('Unsafe package inventory', [
      `${relativePath} is executable`,
    ])
  }
  if (stats.size > playbookPackageValidationLimits.maxFileBytes) {
    throw new ContentValidationError('Invalid package inventory', [
      {
        path: relativePath,
        code: 'package_file_size_exceeded',
        message: `file is ${stats.size} bytes; the limit is ${playbookPackageValidationLimits.maxFileBytes}`,
        remediation: 'Reduce the file size before importing the package.',
      },
    ])
  }
  return readFile(filePath)
}

function declarations(manifest: PlaybookManifest): PackageFileDeclaration[] {
  const packageRecord = record(manifest.package, 'package')
  return array(packageRecord.files, 'package.files').map((item, index) => {
    const declaration = record(item, `package.files[${index}]`)
    return {
      path: string(declaration.path, `package.files[${index}].path`),
      role: string(declaration.role, `package.files[${index}].role`),
      digest: declaration.digest === true,
      exportByDefault: declaration.exportByDefault === true,
    }
  })
}

async function validateExamplesAndEvaluations(
  manifest: PlaybookManifest,
  files: ImportedPackageFile[],
): Promise<ContentValidationIssueInput[]> {
  const issues: ContentValidationIssueInput[] = []
  const metadata = record(manifest.metadata, 'metadata')
  const spec = record(manifest.spec, 'spec')
  const quality = record(manifest.quality, 'quality')
  const inputMap = new Map(
    array(spec.inputs, 'spec.inputs').map((item) => {
      const input = record(item, 'input')
      return [string(input.key, 'input.key'), input] as const
    }),
  )
  const evaluationIds = new Set<string>()
  const validateEvaluation = await getEvaluationValidator()

  for (const file of files) {
    if (
      (file.role !== 'evaluation' && file.role !== 'example') ||
      typeof file.content !== 'string'
    ) {
      continue
    }
    let parsed: JsonValue
    try {
      parsed = parseSafeYaml(file.content, file.path)
    } catch (error) {
      if (error instanceof ContentValidationError) issues.push(...error.issues)
      else issues.push(String(error))
      continue
    }
    const document = record(parsed, file.path)
    if (file.role === 'evaluation') {
      if (!validateEvaluation(document)) {
        issues.push(
          ...(validateEvaluation.errors ?? []).map(
            (issue) => `${file.path}${formatSchemaIssue(issue)}`,
          ),
        )
      }
      const evaluationMetadata = record(
        document.metadata,
        `${file.path}.metadata`,
      )
      const evaluationSpec = record(document.spec, `${file.path}.spec`)
      const id = string(evaluationMetadata.id, `${file.path}.metadata.id`)
      evaluationIds.add(id)
      if (!id.startsWith(`${string(metadata.slug, 'metadata.slug')}.`)) {
        issues.push(
          `${file.path} evaluation ID does not match the package slug`,
        )
      }
      if (evaluationSpec.playbookVersion !== metadata.version) {
        issues.push(`${file.path} playbook version does not match package`)
      }
      const inputFile = string(
        evaluationSpec.inputFile,
        `${file.path}.spec.inputFile`,
      )
      const normalizedInputPath = path.posix.normalize(
        path.posix.join(path.posix.dirname(file.path), inputFile),
      )
      if (
        normalizedInputPath.startsWith('../') ||
        !files.some((item) => item.path === normalizedInputPath)
      ) {
        issues.push(`${file.path} inputFile is missing or escapes package`)
      }
    } else {
      const playbook = record(document.playbook, `${file.path}.playbook`)
      if (
        playbook.slug !== metadata.slug ||
        playbook.version !== metadata.version
      ) {
        issues.push(`${file.path} playbook identity does not match package`)
      }
      const supplied = record(document.inputs, `${file.path}.inputs`)
      for (const [key, input] of inputMap) {
        if (input.required === true && !(key in supplied))
          issues.push(`${file.path} is missing required input ${key}`)
        if (
          key in supplied &&
          !typeMatches(supplied[key]!, string(input.type, `input ${key}.type`))
        ) {
          issues.push(`${file.path} input ${key} has the wrong type`)
        }
      }
    }
  }

  const claimed = new Set(
    array(quality.evaluationCaseIds, 'quality.evaluationCaseIds').map((id) =>
      string(id, 'evaluation id'),
    ),
  )
  if (
    claimed.size !== evaluationIds.size ||
    [...claimed].some((id) => !evaluationIds.has(id))
  ) {
    issues.push('quality evaluation IDs do not match declared evaluation files')
  }
  return issues
}

interface UntrustedPackageFileRecord {
  readonly path: string
  readonly role?: string
  readonly content: string | Uint8Array
}

function packageFileBytes(file: UntrustedPackageFileRecord): Uint8Array {
  if (typeof file.content === 'string') {
    return Buffer.from(file.content, 'utf8')
  }
  if (!(file.content instanceof Uint8Array)) {
    throw new ContentValidationError('Invalid package inventory', [
      {
        path: file.path || '/',
        code: 'package_file_content_invalid',
        message: 'file content must be a string or Uint8Array',
        remediation: 'Supply each package file as UTF-8 text or raw bytes.',
      },
    ])
  }
  return file.content
}

function isSafePackagePath(candidate: string): boolean {
  const segments = candidate.split('/')
  return (
    candidate.length > 0 &&
    candidate !== '.' &&
    !candidate.includes('\\') &&
    !candidate.includes('\0') &&
    candidate === path.posix.normalize(candidate) &&
    !path.posix.isAbsolute(candidate) &&
    !segments.includes('..') &&
    !segments.includes('.') &&
    !segments.includes('')
  )
}

async function validatePackageFileRecords(
  records: readonly UntrustedPackageFileRecord[],
  requireDeclaredRoles: boolean,
): Promise<ImportedPlaybookRecord> {
  const inventoryIssues: ContentValidationIssue[] = []
  if (records.length > playbookPackageValidationLimits.maxFiles) {
    inventoryIssues.push({
      path: '/',
      code: 'package_file_count_exceeded',
      message: `package contains ${records.length} files; the limit is ${playbookPackageValidationLimits.maxFiles}`,
      remediation: 'Remove unnecessary files before importing the package.',
    })
  }

  const seenPaths = new Set<string>()
  const portablePaths = new Set<string>()
  let totalBytes = 0
  for (const file of records) {
    if (typeof file.path !== 'string') {
      inventoryIssues.push({
        path: '/',
        code: 'package_path_invalid',
        message: 'every file path must be a string',
        remediation: 'Supply a string path for every package file record.',
      })
      continue
    }
    if (requireDeclaredRoles && typeof file.role !== 'string') {
      inventoryIssues.push({
        path: file.path || '/',
        code: 'package_file_role_invalid',
        message: 'every file role must be a string',
        remediation:
          'Supply manifest for playbook.yaml and the manifest-declared role for every other file.',
      })
    }
    if (!isSafePackagePath(file.path)) {
      inventoryIssues.push({
        path: file.path || '/',
        code: 'package_path_unsafe',
        message: 'path is not a safe normalized package path',
        remediation:
          'Use a non-empty slash-separated relative path without traversal, dot segments, backslashes or NUL bytes.',
      })
    }
    const duplicatePath = seenPaths.has(file.path)
    if (duplicatePath) {
      inventoryIssues.push({
        path: file.path || '/',
        code: 'package_path_duplicate',
        message: 'path occurs more than once in the supplied inventory',
        remediation: 'Supply exactly one record for every package path.',
      })
    }
    seenPaths.add(file.path)
    const portablePath = file.path.normalize('NFC').toLowerCase()
    if (portablePaths.has(portablePath) && !duplicatePath) {
      inventoryIssues.push({
        path: file.path || '/',
        code: 'package_path_collision',
        message:
          'path collides with another package path on portable filesystems',
        remediation:
          'Rename files so paths are unique after Unicode normalization and case folding.',
      })
    }
    portablePaths.add(portablePath)

    const sizeBytes = packageFileBytes(file).byteLength
    totalBytes += sizeBytes
    if (sizeBytes > playbookPackageValidationLimits.maxFileBytes) {
      inventoryIssues.push({
        path: file.path || '/',
        code: 'package_file_size_exceeded',
        message: `file is ${sizeBytes} bytes; the limit is ${playbookPackageValidationLimits.maxFileBytes}`,
        remediation: 'Reduce the file size before importing the package.',
      })
    }
  }
  if (totalBytes > playbookPackageValidationLimits.maxTotalBytes) {
    inventoryIssues.push({
      path: '/',
      code: 'package_total_size_exceeded',
      message: `package is ${totalBytes} bytes; the limit is ${playbookPackageValidationLimits.maxTotalBytes}`,
      remediation: 'Reduce the total package size before importing it.',
    })
  }
  if (inventoryIssues.length > 0) {
    throw new ContentValidationError(
      'Invalid package inventory',
      inventoryIssues,
    )
  }

  const manifestFiles = records.filter((file) => file.path === 'playbook.yaml')
  if (manifestFiles.length !== 1) {
    throw new ContentValidationError('Invalid package inventory', [
      {
        path: 'playbook.yaml',
        code: 'package_manifest_missing',
        message: 'playbook.yaml is missing',
        remediation: 'Include exactly one canonical playbook.yaml manifest.',
      },
    ])
  }
  const manifestFile = manifestFiles[0]!
  if (requireDeclaredRoles && manifestFile.role !== 'manifest') {
    throw new ContentValidationError('Invalid package inventory', [
      {
        path: 'playbook.yaml',
        code: 'package_file_role_mismatch',
        message: 'playbook.yaml must use the manifest role',
        remediation: 'Set the playbook.yaml file record role to manifest.',
      },
    ])
  }

  const manifestText = normalizePackageText(
    packageFileBytes(manifestFile),
    'playbook.yaml',
  )
  const parsedManifest = parseSafeYaml(manifestText, 'playbook.yaml')
  const validateManifest = await getManifestValidator()
  if (!validateManifest(parsedManifest)) {
    throw new ContentValidationError(
      'Playbook manifest failed JSON Schema validation',
      (validateManifest.errors ?? []).map(formatSchemaIssue),
    )
  }
  const manifest = parsedManifest as PlaybookManifest
  const declared = declarations(manifest)
  const declaredPaths = declared.map((item) => item.path)
  const actualPaths = records
    .map((item) => item.path)
    .filter((item) => item !== 'playbook.yaml')
  const issues: string[] = []
  if (new Set(declaredPaths).size !== declaredPaths.length)
    issues.push('package.files contains duplicate paths')
  if (
    new Set(declared.map((item) => `${item.path}\0${item.role}`)).size !==
    declared.length
  ) {
    issues.push('package.files contains duplicate path/role pairs')
  }
  const missing = declaredPaths.filter((item) => !actualPaths.includes(item))
  const undeclared = actualPaths.filter((item) => !declaredPaths.includes(item))
  if (missing.length > 0 || undeclared.length > 0) {
    issues.push(
      `package inventory mismatch; missing=${JSON.stringify(missing)}, undeclared=${JSON.stringify(undeclared)}`,
    )
  }
  for (const declaration of declared) {
    const segments = declaration.path.split('/')
    if (
      declaration.path !== path.posix.normalize(declaration.path) ||
      path.posix.isAbsolute(declaration.path) ||
      segments.includes('..') ||
      segments.includes('')
    ) {
      issues.push(`${declaration.path} is not a safe normalized package path`)
    }
    if (
      segments[0] === 'scripts' ||
      executableExtensions.has(
        path.posix.extname(declaration.path).toLowerCase(),
      )
    ) {
      issues.push(
        `${declaration.path} is executable package content and is prohibited in the MVP`,
      )
    }
    const supplied = records.find((item) => item.path === declaration.path)
    if (
      requireDeclaredRoles &&
      supplied &&
      supplied.role !== declaration.role
    ) {
      issues.push(
        `${declaration.path} supplied role ${JSON.stringify(supplied.role)} does not match manifest role ${JSON.stringify(declaration.role)}`,
      )
    }
  }
  const spec = record(manifest.spec, 'spec')
  const template = record(spec.template, 'spec.template')
  const mainTemplate = string(template.main, 'spec.template.main')
  if (
    declared.find((item) => item.path === mainTemplate)?.role !== 'template'
  ) {
    issues.push('main template must be declared with role template')
  }
  for (const partial of array(template.partials, 'spec.template.partials')) {
    const partialPath = string(partial, 'partial path')
    if (
      declared.find((item) => item.path === partialPath)?.role !== 'partial'
    ) {
      issues.push(`partial ${partialPath} must be declared with role partial`)
    }
  }
  const metadata = record(manifest.metadata, 'metadata')
  if (
    metadata.lifecycle !== 'draft' &&
    !declared.some((item) => item.role === 'changelog')
  ) {
    issues.push('published package must declare a changelog')
  }
  if (issues.length > 0)
    throw new ContentValidationError('Invalid package inventory', issues)

  const files: ImportedPackageFile[] = []
  for (const declaration of declared) {
    const supplied = records.find((item) => item.path === declaration.path)!
    const bytes = packageFileBytes(supplied)
    const content =
      textRoles.has(declaration.role) ||
      textExtensions.has(path.posix.extname(declaration.path).toLowerCase())
        ? normalizePackageText(bytes, declaration.path)
        : bytes
    const contentBytes =
      typeof content === 'string' ? Buffer.from(content, 'utf8') : content
    files.push({
      ...declaration,
      sizeBytes: contentBytes.byteLength,
      sha256: sha256(contentBytes),
      content,
    })
  }
  files.sort((left, right) =>
    Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)),
  )
  const mainFile = files.find((item) => item.path === mainTemplate)
  if (!mainFile || typeof mainFile.content !== 'string') {
    throw new ContentValidationError('Invalid package template', [
      `${mainTemplate} is not normalized text`,
    ])
  }

  const templateSource = [
    mainFile.content,
    ...files
      .filter(
        (item): item is ImportedPackageFile & { content: string } =>
          item.role === 'partial' && typeof item.content === 'string',
      )
      .map((item) => item.content),
  ].join('\n')
  const semanticIssues: ContentValidationIssueInput[] =
    validateManifestSemantics(manifest, templateSource)
  semanticIssues.push(
    ...(await validateExamplesAndEvaluations(manifest, files)),
  )
  if (semanticIssues.length > 0) {
    throw new ContentValidationError(
      'Playbook package failed semantic validation',
      semanticIssues,
    )
  }

  const digestPayload: JsonValue = {
    algorithm: 'devrunbook-package-v1',
    manifest,
    files: files
      .filter((file) => file.digest)
      .map((file) => ({
        path: file.path,
        role: file.role,
        sizeBytes: file.sizeBytes,
        sha256: file.sha256,
      })),
  }
  const intent = record(spec.intent, 'spec.intent')
  const compatibility = record(spec.compatibility, 'spec.compatibility')
  const tags = array(metadata.tags, 'metadata.tags').map((tag) =>
    string(tag, 'tag'),
  )
  const stacks = [
    'languages',
    'frameworks',
    'packageManagers',
    'databases',
    'deploymentTypes',
  ].flatMap((field) =>
    array(compatibility[field], `compatibility.${field}`).map((item) =>
      string(item, field),
    ),
  )
  const searchProjection: PlaybookSearchProjection = {
    title: string(metadata.title, 'metadata.title'),
    summary: string(metadata.summary, 'metadata.summary'),
    category: string(metadata.category, 'metadata.category'),
    tags,
    problem: string(intent.problem, 'spec.intent.problem'),
    outcome: string(intent.outcome, 'spec.intent.outcome'),
    stacks,
    searchText: [
      metadata.title,
      metadata.summary,
      metadata.category,
      ...tags,
      intent.problem,
      intent.outcome,
      ...stacks,
    ].join('\n'),
  }

  return {
    logicalId: string(metadata.id, 'metadata.id'),
    slug: string(metadata.slug, 'metadata.slug'),
    namespace: 'builtin',
    sourceType: 'built_in',
    semanticVersion: string(metadata.version, 'metadata.version'),
    lifecycle: string(metadata.lifecycle, 'metadata.lifecycle'),
    packageApiVersion: string(manifest.apiVersion, 'apiVersion'),
    title: searchProjection.title,
    summary: searchProjection.summary,
    category: searchProjection.category,
    riskTier: string(metadata.riskTier, 'metadata.riskTier'),
    packageJson: manifest,
    templateText: mainFile.content,
    contentDigest: sha256(canonicalJson(digestPayload)),
    searchProjection,
    files,
  }
}

/**
 * Validates and materializes an explicitly supplied package without touching
 * the filesystem. The caller retains ownership of all buffers and this
 * function never executes package content.
 */
export async function validatePlaybookPackageFiles(
  records: readonly PlaybookPackageFileRecord[],
): Promise<ImportedPlaybookRecord> {
  return validatePackageFileRecords(records, true)
}

/**
 * Validates raw package archive entries in memory. File roles are taken only
 * from the canonical, schema-valid manifest; archive metadata cannot override
 * them.
 */
export async function validatePlaybookPackageArchiveFiles(
  records: readonly PlaybookPackageArchiveFileRecord[],
): Promise<ImportedPlaybookRecord> {
  return validatePackageFileRecords(records, false)
}

export async function loadPlaybookPackage(
  packageRoot: string,
): Promise<ImportedPlaybookRecord> {
  const rootStats = await lstat(packageRoot)
  if (!rootStats.isDirectory() || rootStats.isSymbolicLink()) {
    throw new ContentValidationError('Unsafe package inventory', [
      'package root must be a regular directory, not a symbolic link',
    ])
  }
  const allPaths = await walkPackageFiles(packageRoot)
  const records: UntrustedPackageFileRecord[] = []
  for (const relativePath of allPaths) {
    records.push({
      path: relativePath,
      content: await readRegularFile(
        path.join(packageRoot, ...relativePath.split('/')),
        relativePath,
      ),
    })
  }
  return validatePackageFileRecords(records, false)
}

function catalogIssue(
  pathValue: string,
  code: string,
  message: string,
  remediation: string,
): ContentValidationIssue {
  return { path: pathValue, code, message, remediation }
}

async function validateBuiltInsAgainstSeedCatalog(
  records: readonly ImportedPlaybookRecord[],
  catalogPath: string,
): Promise<void> {
  let catalogText: string
  try {
    catalogText = normalizePackageText(
      await readRegularFile(catalogPath, 'catalog/seed-catalog.yaml'),
      'catalog/seed-catalog.yaml',
    )
  } catch (error) {
    if (error instanceof ContentValidationError) throw error
    throw new ContentValidationError('Cannot read seed catalog', [
      catalogIssue(
        'catalog/seed-catalog.yaml',
        'seed_catalog_unavailable',
        error instanceof Error ? error.message : String(error),
        'Provide the governed seed catalog before importing built-in packages.',
      ),
    ])
  }
  const catalog = parseSafeYaml(catalogText, 'catalog/seed-catalog.yaml')
  const validateCatalog = await getSeedCatalogValidator()
  if (!validateCatalog(catalog)) {
    throw new ContentValidationError(
      'Seed catalog failed JSON Schema validation',
      (validateCatalog.errors ?? []).map((schemaError) =>
        catalogIssue(
          `catalog/seed-catalog.yaml${schemaError.instancePath || '/'}`,
          'seed_catalog_schema_invalid',
          schemaError.message ?? 'Seed catalog is invalid',
          'Correct the catalog value so it conforms to schemas/seed-catalog.schema.json.',
        ),
      ),
    )
  }

  const document = record(catalog, 'catalog')
  const metadata = record(document.metadata, 'catalog.metadata')
  const entries = array(document.playbooks, 'catalog.playbooks').map(
    (entry, index) => ({
      index,
      value: record(entry, `catalog.playbooks[${index}]`),
    }),
  )
  const p0Entries = entries.filter(({ value }) => value.priority === 'P0')
  const issues: ContentValidationIssue[] = []
  if (
    metadata.count !== seedCatalogCount ||
    entries.length !== seedCatalogCount ||
    metadata.publishableCount !== builtInPlaybookCount ||
    p0Entries.length !== builtInPlaybookCount
  ) {
    issues.push(
      catalogIssue(
        'catalog/seed-catalog.yaml/metadata',
        'seed_catalog_count_mismatch',
        `Seed catalog must declare ${seedCatalogCount} entries and ${builtInPlaybookCount} publishable P0 packages`,
        'Restore the governed catalog counts and P0 priority assignments.',
      ),
    )
  }

  const recordsBySlug = new Map(records.map((item) => [item.slug, item]))
  const p0Slugs = new Set<string>()
  for (const { index, value: entry } of p0Entries) {
    const slug = string(entry.slug, `catalog.playbooks[${index}].slug`)
    p0Slugs.add(slug)
    const basePath = `catalog/seed-catalog.yaml/playbooks/${index}`
    if (entry.deliveryStatus !== 'publishable-package') {
      issues.push(
        catalogIssue(
          `${basePath}/deliveryStatus`,
          'p0_not_publishable',
          `P0 ${slug} must have deliveryStatus publishable-package`,
          'Mark the P0 entry publishable only after its matching package is ready.',
        ),
      )
    }
    const imported = recordsBySlug.get(slug)
    if (!imported) {
      issues.push(
        catalogIssue(
          `${basePath}/slug`,
          'p0_package_missing',
          `P0 ${slug} has no matching runtime package`,
          `Add content/playbooks/${slug} or correct the catalog identity.`,
        ),
      )
      continue
    }
    const importedSpec = record(imported.packageJson.spec, 'spec')
    const autonomy = record(importedSpec.autonomy, 'spec.autonomy')
    const comparisons = [
      ['id', imported.logicalId, entry.id],
      ['slug', imported.slug, entry.slug],
      ['title', imported.title, entry.title],
      ['category', imported.category, entry.category],
      ['type', importedSpec.type, entry.type],
      ['riskTier', imported.riskTier, entry.riskTier],
      ['defaultMode', importedSpec.defaultMode, entry.defaultMode],
      ['defaultAutonomy', autonomy.default, entry.defaultAutonomy],
    ] as const
    for (const [field, actual, expected] of comparisons) {
      if (actual !== expected) {
        issues.push(
          catalogIssue(
            `${basePath}/${field}`,
            'p0_catalog_mismatch',
            `P0 ${slug} ${field} differs from its runtime package`,
            `Align ${field} in the package and seed catalog; package value is ${JSON.stringify(actual)} and catalog value is ${JSON.stringify(expected)}.`,
          ),
        )
      }
    }
  }
  for (const record of records) {
    if (!p0Slugs.has(record.slug)) {
      issues.push(
        catalogIssue(
          `content/playbooks/${record.slug}`,
          'runtime_package_not_p0',
          `Runtime package ${record.slug} is not a P0 seed-catalog entry`,
          'Move backlog content out of the runtime package directory or promote it through catalog governance.',
        ),
      )
    }
  }
  if (issues.length > 0) {
    throw new ContentValidationError(
      'Built-in packages do not match the seed catalog',
      issues,
    )
  }
}

export async function loadBuiltInPlaybookRecords(
  contentRoot = defaultBuiltInContentRoot,
  seedCatalogPath = defaultSeedCatalogPath,
): Promise<ImportedPlaybookRecord[]> {
  const rootEntries = await readdir(contentRoot, { withFileTypes: true })
  const unsafeRootEntries = rootEntries.filter((entry) => !entry.isDirectory())
  if (unsafeRootEntries.length > 0) {
    throw new ContentValidationError('Invalid built-in content root', [
      `non-directory entries: ${unsafeRootEntries.map((entry) => entry.name).join(', ')}`,
    ])
  }
  const directories = rootEntries.map((entry) => entry.name).sort()
  if (directories.length !== builtInPlaybookCount) {
    throw new ContentValidationError('Invalid built-in catalog', [
      `expected ${builtInPlaybookCount} packages but found ${directories.length}`,
    ])
  }
  const settledRecords = await Promise.allSettled(
    directories.map((directory) =>
      loadPlaybookPackage(path.join(contentRoot, directory)),
    ),
  )
  const packageIssues: ContentValidationIssue[] = []
  const records: ImportedPlaybookRecord[] = []
  settledRecords.forEach((result, index) => {
    const directory = directories[index]!
    if (result.status === 'fulfilled') {
      records.push(result.value)
      return
    }
    if (result.reason instanceof ContentValidationError) {
      packageIssues.push(
        ...result.reason.issues.map((issue) => ({
          ...issue,
          path: `content/playbooks/${directory}${issue.path === '/' ? '' : `/${issue.path.replace(/^\/+/, '')}`}`,
        })),
      )
    } else {
      packageIssues.push(
        catalogIssue(
          `content/playbooks/${directory}`,
          'package_validation_failed',
          result.reason instanceof Error
            ? result.reason.message
            : String(result.reason),
          'Correct the package and run content validation again.',
        ),
      )
    }
  })
  if (packageIssues.length > 0) {
    throw new ContentValidationError(
      'Built-in package validation failed',
      packageIssues,
    )
  }
  const seenIdentities = new Set<string>()
  const seenSlugs = new Set<string>()
  for (const record of records) {
    const identityVersion = `${record.logicalId}@${record.semanticVersion}`
    const slugVersion = `${record.slug}@${record.semanticVersion}`
    if (seenIdentities.has(identityVersion)) {
      throw new ContentValidationError('Duplicate built-in package', [
        identityVersion,
      ])
    }
    if (seenSlugs.has(slugVersion)) {
      throw new ContentValidationError(
        'Duplicate built-in package slug/version',
        [slugVersion],
      )
    }
    seenIdentities.add(identityVersion)
    seenSlugs.add(slugVersion)
  }
  await validateBuiltInsAgainstSeedCatalog(records, seedCatalogPath)
  return records.sort((left, right) =>
    left.slug.localeCompare(right.slug, 'en'),
  )
}

export async function loadBuiltInPlaybooks(
  contentRoot = defaultBuiltInContentRoot,
): Promise<ImportedPlaybookSummary[]> {
  return (await loadBuiltInPlaybookRecords(contentRoot)).map((record) => ({
    slug: record.slug,
    title: record.title,
    version: record.semanticVersion,
    lifecycle: record.lifecycle,
    category: record.category,
    riskTier: record.riskTier,
    summary: record.summary,
    digest: record.contentDigest,
  }))
}
