import { createHash } from 'node:crypto'

import {
  encodeDeterministicZip,
  readBoundedZip,
  RunPackError,
} from './run-pack'

const encoder = new TextEncoder()
const safePathPattern = /^[A-Za-z0-9._/-]+$/u
const windowsReservedName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu

/**
 * These values intentionally mirror `@devrunbook/content` package validation
 * limits without introducing an artifacts -> content domain dependency.
 */
export const defaultPlaybookPackageArchiveLimits = Object.freeze({
  maxArchiveBytes: 11 * 1024 * 1024,
  maxExpandedBytes: 10 * 1024 * 1024,
  maxFiles: 201,
  maxFileBytes: 1024 * 1024,
})

export interface PlaybookPackageArchiveLimits {
  readonly maxArchiveBytes: number
  readonly maxExpandedBytes: number
  readonly maxFiles: number
  readonly maxFileBytes: number
}

export interface PlaybookPackageArchiveFile {
  readonly path: string
  readonly role: string
  readonly content: string | Uint8Array
}

export interface ImportedPlaybookPackageFile {
  readonly path: string
  readonly content: Uint8Array
}

export interface ExportedPlaybookPackageArchive {
  readonly bytes: Uint8Array
  readonly sha256: string
  readonly files: readonly ImportedPlaybookPackageFile[]
}

export interface ImportedPlaybookPackageArchive {
  readonly files: readonly ImportedPlaybookPackageFile[]
  readonly sha256: string
}

export type PlaybookPackageArchiveErrorCode =
  | 'playbook_archive_input_invalid'
  | 'playbook_archive_limit'
  | 'playbook_archive_path_unsafe'
  | 'playbook_archive_invalid'

export class PlaybookPackageArchiveError extends Error {
  constructor(
    readonly code: PlaybookPackageArchiveErrorCode,
    readonly path: string,
    message: string,
  ) {
    super(`${path}: ${message}`)
    this.name = 'PlaybookPackageArchiveError'
  }
}

function mergeLimits(
  overrides?: Partial<PlaybookPackageArchiveLimits>,
): PlaybookPackageArchiveLimits {
  const limits = { ...defaultPlaybookPackageArchiveLimits, ...overrides }
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new PlaybookPackageArchiveError(
        'playbook_archive_input_invalid',
        `limits.${name}`,
        'must be a positive safe integer',
      )
    }
  }
  return limits
}

function assertSafePath(candidate: string, label: string): void {
  if (
    candidate.length === 0 ||
    candidate.length > 500 ||
    !safePathPattern.test(candidate) ||
    candidate.startsWith('/') ||
    candidate.endsWith('/') ||
    candidate.includes('//') ||
    candidate.includes('\\') ||
    candidate.includes('\0')
  ) {
    throw new PlaybookPackageArchiveError(
      'playbook_archive_path_unsafe',
      label,
      'must be a normalized relative ASCII file path',
    )
  }
  for (const segment of candidate.split('/')) {
    if (
      segment === '.' ||
      segment === '..' ||
      segment.endsWith('.') ||
      segment.endsWith(' ') ||
      windowsReservedName.test(segment)
    ) {
      throw new PlaybookPackageArchiveError(
        'playbook_archive_path_unsafe',
        label,
        `contains unsafe path segment ${JSON.stringify(segment)}`,
      )
    }
  }
}

function bytesFor(content: string | Uint8Array, path: string): Uint8Array {
  if (typeof content === 'string') return encoder.encode(content)
  if (!(content instanceof Uint8Array)) {
    throw new PlaybookPackageArchiveError(
      'playbook_archive_input_invalid',
      path,
      'content must be a string or Uint8Array',
    )
  }
  return content.slice()
}

function compareUtf8(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'))
}

function archiveDigest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function mapZipError(error: unknown): never {
  if (!(error instanceof RunPackError)) throw error
  const code: PlaybookPackageArchiveErrorCode =
    error.code === 'run_pack_archive_limit'
      ? 'playbook_archive_limit'
      : error.code === 'run_pack_path_unsafe'
        ? 'playbook_archive_path_unsafe'
        : 'playbook_archive_invalid'
  const prefix = `${error.path}: `
  const message = error.message.startsWith(prefix)
    ? error.message.slice(prefix.length)
    : error.message
  throw new PlaybookPackageArchiveError(code, error.path, message)
}

function validateInventory(
  files: readonly PlaybookPackageArchiveFile[],
  limits: PlaybookPackageArchiveLimits,
): ImportedPlaybookPackageFile[] {
  if (files.length === 0 || files.length > limits.maxFiles) {
    throw new PlaybookPackageArchiveError(
      'playbook_archive_limit',
      'files',
      `must contain between 1 and ${limits.maxFiles} files`,
    )
  }
  const seen = new Set<string>()
  const result: ImportedPlaybookPackageFile[] = []
  let totalBytes = 0
  let manifestCount = 0
  for (const [index, file] of files.entries()) {
    const label = `files[${index}]`
    assertSafePath(file.path, `${label}.path`)
    const collisionKey = file.path.normalize('NFC').toLowerCase()
    if (seen.has(collisionKey)) {
      throw new PlaybookPackageArchiveError(
        'playbook_archive_input_invalid',
        `${label}.path`,
        'duplicates or case-collides with another package path',
      )
    }
    seen.add(collisionKey)
    if (
      typeof file.role !== 'string' ||
      !/^[a-z][a-z0-9-]{0,63}$/u.test(file.role)
    ) {
      throw new PlaybookPackageArchiveError(
        'playbook_archive_input_invalid',
        `${label}.role`,
        'must be a normalized package role',
      )
    }
    if (file.path === 'playbook.yaml') {
      manifestCount += 1
      if (file.role !== 'manifest') {
        throw new PlaybookPackageArchiveError(
          'playbook_archive_input_invalid',
          `${label}.role`,
          'playbook.yaml must use the reserved manifest role',
        )
      }
    } else if (file.role === 'manifest') {
      throw new PlaybookPackageArchiveError(
        'playbook_archive_input_invalid',
        `${label}.role`,
        'the manifest role is reserved for playbook.yaml',
      )
    }
    const content = bytesFor(file.content, `${label}.content`)
    if (content.byteLength > limits.maxFileBytes) {
      throw new PlaybookPackageArchiveError(
        'playbook_archive_limit',
        file.path,
        'single-file expanded limit exceeded',
      )
    }
    totalBytes += content.byteLength
    if (totalBytes > limits.maxExpandedBytes) {
      throw new PlaybookPackageArchiveError(
        'playbook_archive_limit',
        'files',
        'expanded package limit exceeded',
      )
    }
    result.push({ path: file.path, content })
  }
  if (manifestCount !== 1) {
    throw new PlaybookPackageArchiveError(
      'playbook_archive_input_invalid',
      'playbook.yaml',
      'exactly one manifest file is required',
    )
  }
  return result.sort((left, right) => compareUtf8(left.path, right.path))
}

export function exportPlaybookPackageArchive(
  files: readonly PlaybookPackageArchiveFile[],
  limitOverrides?: Partial<PlaybookPackageArchiveLimits>,
): ExportedPlaybookPackageArchive {
  const limits = mergeLimits(limitOverrides)
  const inventory = validateInventory(files, limits)
  const bytes = encodeDeterministicZip(
    inventory.map((file) => ({ path: file.path, bytes: file.content })),
  )
  if (bytes.byteLength > limits.maxArchiveBytes) {
    throw new PlaybookPackageArchiveError(
      'playbook_archive_limit',
      'archive',
      'compressed archive limit exceeded',
    )
  }
  return {
    bytes,
    sha256: archiveDigest(bytes),
    files: inventory.map((file) => ({
      path: file.path,
      content: file.content.slice(),
    })),
  }
}

export function importPlaybookPackageArchive(
  archive: Uint8Array,
  limitOverrides?: Partial<PlaybookPackageArchiveLimits>,
): ImportedPlaybookPackageArchive {
  if (!(archive instanceof Uint8Array)) {
    throw new PlaybookPackageArchiveError(
      'playbook_archive_input_invalid',
      'archive',
      'must be a Uint8Array',
    )
  }
  const limits = mergeLimits(limitOverrides)
  try {
    const entries = readBoundedZip(archive, limits)
    if (!entries.some((entry) => entry.path === 'playbook.yaml')) {
      throw new PlaybookPackageArchiveError(
        'playbook_archive_invalid',
        'playbook.yaml',
        'required manifest file is missing',
      )
    }
    return {
      files: entries
        .sort((left, right) => compareUtf8(left.path, right.path))
        .map((entry) => ({
          path: entry.path,
          content: entry.bytes.slice(),
        })),
      sha256: archiveDigest(archive),
    }
  } catch (error) {
    if (error instanceof PlaybookPackageArchiveError) throw error
    mapZipError(error)
  }
}
