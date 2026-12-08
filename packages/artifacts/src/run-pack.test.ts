import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import {
  RunPackError,
  createRunPack,
  createTaskMarkdown,
  verifyRunPack,
  type CreateRunPackInput,
} from './run-pack'

const prompt = '# Mission\n\nImplement the bounded change.\n'

function hash(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

function input(
  overrides: Partial<CreateRunPackInput> = {},
): CreateRunPackInput {
  return {
    slug: 'safe-refactor',
    run: {
      id: '019fa0c7-e928-7720-b3f5-3c703b8a7ab6',
      playbookId: 'engineering.safe-refactor',
      playbookVersion: '1.2.0',
      playbookDigest: 'a'.repeat(64),
      repositoryProfileDigest: 'b'.repeat(64),
      renderDigest: hash(prompt),
      generatedAt: '2026-07-27T09:30:00.000Z',
      platformVersion: '1.0.0',
    },
    renderedPrompt: prompt,
    repositoryContext: '# Repository context\n\nProtected: `infra/`.\n',
    ...overrides,
  }
}

interface LocatedEntry {
  readonly centralOffset: number
  readonly localOffset: number
  readonly dataOffset: number
  readonly size: number
  readonly path: string
}

function entries(bytes: Uint8Array): LocatedEntry[] {
  const buffer = Buffer.from(bytes)
  const end = buffer.byteLength - 22
  const count = buffer.readUInt16LE(end + 10)
  let cursor = buffer.readUInt32LE(end + 16)
  const result: LocatedEntry[] = []
  for (let index = 0; index < count; index += 1) {
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    result.push({
      centralOffset: cursor,
      localOffset,
      dataOffset: localOffset + 30 + localNameLength + localExtraLength,
      size: buffer.readUInt32LE(cursor + 24),
      path: buffer
        .subarray(cursor + 46, cursor + 46 + nameLength)
        .toString('utf8'),
    })
    cursor += 46 + nameLength + extraLength + commentLength
  }
  return result
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  }
  return value >>> 0
})

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`
}

function replaceEntryPath(
  archive: Uint8Array,
  currentRelativePath: string,
  replacementRelativePath: string,
): Uint8Array {
  expect(Buffer.byteLength(replacementRelativePath)).toBe(
    Buffer.byteLength(currentRelativePath),
  )
  const result = Buffer.from(archive)
  const located = entries(result).find((entry) =>
    entry.path.endsWith(`/${currentRelativePath}`),
  )!
  const original = Buffer.from(located.path, 'utf8')
  const replacement = Buffer.from(
    `${located.path.slice(0, -currentRelativePath.length)}${replacementRelativePath}`,
    'utf8',
  )
  expect(replacement.byteLength).toBe(original.byteLength)
  replacement.copy(result, located.centralOffset + 46)
  replacement.copy(result, located.localOffset + 30)
  return result
}

function replaceStoredEntryContent(
  archive: Uint8Array,
  relativePath: string,
  transform: (content: string) => string,
): Uint8Array {
  const result = Buffer.from(archive)
  const located = entries(result).find((entry) =>
    entry.path.endsWith(`/${relativePath}`),
  )!
  const current = result
    .subarray(located.dataOffset, located.dataOffset + located.size)
    .toString('utf8')
  const replacement = Buffer.from(transform(current), 'utf8')
  expect(replacement.byteLength).toBe(located.size)
  replacement.copy(result, located.dataOffset)
  const crc = crc32(replacement)
  result.writeUInt32LE(crc, located.localOffset + 14)
  result.writeUInt32LE(crc, located.centralOffset + 16)
  return result
}

describe('deterministic Run Pack generation', () => {
  it('creates byte-identical archives, sorted inventories, and a canonical manifest digest', () => {
    const first = createRunPack(input())
    const second = createRunPack(input())

    expect(first.bytes).toEqual(second.bytes)
    expect(first.sha256).toBe(second.sha256)
    expect(first.filename).toBe('DevRunbook-safe-refactor-019fa0c7-e92.zip')
    expect(first.manifest.files.map((file) => file.path)).toEqual([
      'HANDOFF_TEMPLATE.md',
      'REPOSITORY_CONTEXT.md',
      'RUNBOOK.md',
      'TASK.md',
      'VALIDATION.md',
    ])
    expect(entries(first.bytes).map((entry) => entry.path)).toEqual(
      [...entries(first.bytes).map((entry) => entry.path)].sort(),
    )
    expect(first.taskMarkdown).toContain(first.manifest.run.renderDigest)
    expect(first.taskMarkdown.endsWith('\n')).toBe(true)
    expect(first.taskMarkdown).not.toContain('\r')

    const verified = verifyRunPack(first.bytes)
    expect(verified.rootDirectory).toBe(first.rootDirectory)
    expect(verified.archiveSha256).toBe(first.sha256)
    expect(verified.manifest).toEqual(first.manifest)
    expect(verified.files.get('TASK.md')).toEqual(
      new TextEncoder().encode(first.taskMarkdown),
    )
  })

  it('normalizes Markdown deterministically and requires the historical prompt digest', () => {
    const crlfPrompt = '# Mission\r\n\r\nImplement.  \r\n'
    const normalized = '# Mission\n\nImplement.\n'
    const configured = input({
      renderedPrompt: crlfPrompt,
      run: { ...input().run, renderDigest: hash(normalized) },
    })
    const task = createTaskMarkdown(configured.run, configured.renderedPrompt)
    expect(task).toContain(normalized)
    expect(task).not.toContain('\r')

    expect(() =>
      createTaskMarkdown(
        { ...configured.run, renderDigest: 'c'.repeat(64) },
        crlfPrompt,
      ),
    ).toThrowError(
      expect.objectContaining({
        code: 'run_pack_input_invalid',
        path: 'renderedPrompt',
      }),
    )
  })

  it('sanitizes archive metadata names without allowing Windows device names', () => {
    const created = createRunPack(input({ slug: 'CON' }))
    expect(created.filename).toMatch(/^DevRunbook-run-CON-/)
    expect(created.filename).not.toContain('..')
  })

  it('rejects unsafe, duplicate, reserved, manifest, and oversized additional files', () => {
    for (const unsafePath of [
      '../escape.md',
      '/absolute.md',
      'nested\\file.md',
      'CON.txt',
      'folder/NUL',
      'trailing.',
      'manifest.json',
      'double//slash.md',
      'unicode-\u202e.md',
    ]) {
      expect(() =>
        createRunPack(
          input({
            additionalFiles: [
              { path: unsafePath, mediaType: 'text/markdown', content: 'safe' },
            ],
          }),
        ),
      ).toThrowError(RunPackError)
    }
    expect(() =>
      createRunPack(
        input({
          additionalFiles: [
            { path: 'EXTRA.md', mediaType: 'text/markdown', content: 'one' },
            { path: 'extra.md', mediaType: 'text/markdown', content: 'two' },
          ],
        }),
      ),
    ).toThrowError(expect.objectContaining({ code: 'run_pack_input_invalid' }))
    expect(() =>
      createRunPack(
        input({
          additionalFiles: [
            {
              path: 'BIG.bin',
              mediaType: 'application/octet-stream',
              content: new Uint8Array(17),
            },
          ],
          limits: { maxFileBytes: 16 },
        }),
      ),
    ).toThrowError(expect.objectContaining({ code: 'run_pack_archive_limit' }))
  })
})

describe('hostile Run Pack verification', () => {
  it.each([
    ['traversal', '../x.md'],
    ['Windows reserved name', 'CON.txt'],
    ['backslash', 'bad\\.md'],
  ])(
    'rejects a %s archive path before reading the manifest',
    (_label, replacement) => {
      const created = createRunPack(input())
      const hostile = replaceEntryPath(created.bytes, 'TASK.md', replacement)
      expect(() => verifyRunPack(hostile)).toThrowError(
        expect.objectContaining({ code: 'run_pack_path_unsafe' }),
      )
    },
  )

  it('rejects duplicate and case-colliding archive entries', () => {
    const created = createRunPack(
      input({
        additionalFiles: [
          { path: 'ALPHA.md', mediaType: 'text/markdown', content: 'alpha' },
          { path: 'BRAVO.md', mediaType: 'text/markdown', content: 'bravo' },
        ],
      }),
    )
    const duplicate = replaceEntryPath(created.bytes, 'BRAVO.md', 'ALPHA.md')
    expect(() => verifyRunPack(duplicate)).toThrowError(
      expect.objectContaining({ code: 'run_pack_archive_invalid' }),
    )
  })

  it('rejects symlinks and other non-regular Unix entries', () => {
    const created = createRunPack(input())
    const hostile = Buffer.from(created.bytes)
    const task = entries(hostile).find((entry) =>
      entry.path.endsWith('/TASK.md'),
    )!
    hostile.writeUInt32LE((0o120777 * 65_536) >>> 0, task.centralOffset + 38)
    expect(() => verifyRunPack(hostile)).toThrowError(
      expect.objectContaining({
        code: 'run_pack_archive_invalid',
        path: task.path,
      }),
    )
  })

  it('rejects local-entry aliases before trusting either payload', () => {
    const created = createRunPack(input())
    const hostile = Buffer.from(created.bytes)
    const located = entries(hostile)
    const task = located.find((entry) => entry.path.endsWith('/TASK.md'))!
    const runbook = located.find((entry) => entry.path.endsWith('/RUNBOOK.md'))!
    hostile.writeUInt32LE(runbook.localOffset, task.centralOffset + 42)
    expect(() => verifyRunPack(hostile)).toThrowError(
      expect.objectContaining({
        code: 'run_pack_archive_invalid',
        path: task.path,
      }),
    )
  })

  it('enforces compressed, expanded, single-file, and file-count limits before manifest trust', () => {
    const created = createRunPack(input())
    expect(() =>
      verifyRunPack(created.bytes, {
        maxArchiveBytes: created.bytes.byteLength - 1,
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'run_pack_archive_limit',
        path: 'archive',
      }),
    )
    expect(() =>
      verifyRunPack(created.bytes, { maxExpandedBytes: 64 }),
    ).toThrowError(expect.objectContaining({ code: 'run_pack_archive_limit' }))
    expect(() =>
      verifyRunPack(created.bytes, { maxFileBytes: 64 }),
    ).toThrowError(expect.objectContaining({ code: 'run_pack_archive_limit' }))
    expect(() =>
      verifyRunPack(created.bytes, { maxFiles: 5, maxManifestFiles: 4 }),
    ).toThrowError(
      expect.objectContaining({
        code: 'run_pack_archive_limit',
        path: 'archive.files',
      }),
    )
  })

  it('rejects undeclared and missing files before checking the manifest digest', () => {
    const created = createRunPack(
      input({
        additionalFiles: [
          { path: 'EXTRA.md', mediaType: 'text/markdown', content: 'extra' },
        ],
      }),
    )
    const changed = replaceStoredEntryContent(
      created.bytes,
      'manifest.json',
      (manifest) => manifest.replace('EXTRA.md', 'EXTRB.md'),
    )
    expect(() => verifyRunPack(changed)).toThrowError(
      expect.objectContaining({ code: 'run_pack_inventory_mismatch' }),
    )
  })

  it('rejects file size and hash mismatches before the manifest digest', () => {
    const created = createRunPack(input())
    const taskChanged = replaceStoredEntryContent(
      created.bytes,
      'TASK.md',
      (task) =>
        task.replace(
          'Implement the bounded change.',
          'Implement the bounded changf.',
        ),
    )
    expect(() => verifyRunPack(taskChanged)).toThrowError(
      expect.objectContaining({
        code: 'run_pack_file_integrity_failed',
        path: 'TASK.md',
      }),
    )

    const taskSize = created.manifest.files.find(
      (file) => file.path === 'TASK.md',
    )!.sizeBytes
    const replacementSize = taskSize + (taskSize % 10 === 9 ? -1 : 1)
    const sizeChanged = replaceStoredEntryContent(
      created.bytes,
      'manifest.json',
      (manifest) =>
        manifest.replace(
          `"sizeBytes": ${taskSize}`,
          `"sizeBytes": ${replacementSize}`,
        ),
    )
    expect(() => verifyRunPack(sizeChanged)).toThrowError(
      expect.objectContaining({
        code: 'run_pack_file_integrity_failed',
        path: 'TASK.md',
      }),
    )
  })

  it('rejects canonical manifest digest mismatches after file integrity passes', () => {
    const created = createRunPack(input())
    const changed = replaceStoredEntryContent(
      created.bytes,
      'manifest.json',
      (manifest) =>
        manifest.replace(
          created.manifest.manifestDigest,
          `${created.manifest.manifestDigest[0] === '0' ? '1' : '0'}${created.manifest.manifestDigest.slice(1)}`,
        ),
    )
    expect(() => verifyRunPack(changed)).toThrowError(
      expect.objectContaining({ code: 'run_pack_manifest_digest_failed' }),
    )
  })

  it('hashes the exact embedded TASK.md prompt instead of trusting its metadata digest', () => {
    const created = createRunPack(input())
    const taskChanged = replaceStoredEntryContent(
      created.bytes,
      'TASK.md',
      (task) =>
        task.replace(
          'Implement the bounded change.',
          'Implement the bounded changf.',
        ),
    )
    const changedTaskBytes = entries(taskChanged).find((entry) =>
      entry.path.endsWith('/TASK.md'),
    )!
    const taskBuffer = Buffer.from(taskChanged).subarray(
      changedTaskBytes.dataOffset,
      changedTaskBytes.dataOffset + changedTaskBytes.size,
    )
    const changedTaskHash = hash(taskBuffer)
    const withFileHash = replaceStoredEntryContent(
      taskChanged,
      'manifest.json',
      (source) =>
        source.replace(
          created.manifest.files.find((file) => file.path === 'TASK.md')!
            .sha256,
          changedTaskHash,
        ),
    )
    const withCanonicalManifest = replaceStoredEntryContent(
      withFileHash,
      'manifest.json',
      (source) => {
        const manifest = JSON.parse(source) as Record<string, unknown>
        const previous = manifest.manifestDigest as string
        delete manifest.manifestDigest
        const next = hash(canonicalJson(manifest))
        return source.replace(previous, next)
      },
    )
    expect(() => verifyRunPack(withCanonicalManifest)).toThrowError(
      expect.objectContaining({
        code: 'run_pack_file_integrity_failed',
        path: 'TASK.md',
      }),
    )
  })

  it('rejects duplicate JSON mapping keys in manifest objects', () => {
    const created = createRunPack(input())
    const changed = replaceStoredEntryContent(
      created.bytes,
      'manifest.json',
      (manifest) => manifest.replace('"mediaType"', '"sizeBytes"'),
    )
    expect(() => verifyRunPack(changed)).toThrowError(
      expect.objectContaining({
        code: 'run_pack_manifest_invalid',
        path: 'manifest.json',
      }),
    )
  })

  it('rejects invalid manifest schema before inventory and digest verification', () => {
    const created = createRunPack(input())
    const changed = replaceStoredEntryContent(
      created.bytes,
      'manifest.json',
      (manifest) =>
        manifest.replace('devrunbook.io/v1alpha1', 'devrunbook.io/v9alpha9'),
    )
    expect(() => verifyRunPack(changed)).toThrowError(
      expect.objectContaining({
        code: 'run_pack_manifest_invalid',
        path: 'manifest.json',
      }),
    )
  })

  it('rejects trailing bytes, ZIP comments, truncation, and unsupported signatures', () => {
    const created = createRunPack(input())
    const trailing = Buffer.concat([created.bytes, Buffer.from([0])])
    const commented = Buffer.from(created.bytes)
    commented.writeUInt16LE(1, commented.byteLength - 2)
    const badSignature = Buffer.from(created.bytes)
    badSignature.writeUInt32LE(0, badSignature.byteLength - 22)
    for (const archive of [
      trailing,
      commented,
      badSignature,
      created.bytes.slice(0, 10),
    ]) {
      expect(() => verifyRunPack(archive)).toThrowError(
        expect.objectContaining({ code: 'run_pack_archive_invalid' }),
      )
    }
  })
})
