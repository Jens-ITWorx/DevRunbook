import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  encodeDeterministicZip,
  exportPlaybookPackageArchive,
  importPlaybookPackageArchive,
  type PlaybookPackageArchiveFile,
} from './index'

const manifest = Buffer.from(
  'apiVersion: devrunbook.io/v1alpha1\nkind: Playbook\n',
)
const prompt = Uint8Array.from([
  0x23, 0x20, 0x50, 0x72, 0x6f, 0x6d, 0x70, 0x74, 0x0a,
])

function packageFiles(): PlaybookPackageArchiveFile[] {
  return [
    { path: 'prompt.md', role: 'template', content: prompt },
    { path: 'playbook.yaml', role: 'manifest', content: manifest },
  ]
}

interface LocatedEntry {
  readonly centralOffset: number
  readonly localOffset: number
  readonly dataOffset: number
  readonly size: number
  readonly path: string
}

function locateEntries(bytes: Uint8Array): LocatedEntry[] {
  const buffer = Buffer.from(bytes)
  const endOffset = buffer.byteLength - 22
  const count = buffer.readUInt16LE(endOffset + 10)
  let cursor = buffer.readUInt32LE(endOffset + 16)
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

function errorCode(action: () => unknown): string | undefined {
  try {
    action()
  } catch (error) {
    return (error as { code?: string }).code
  }
  return undefined
}

describe('playbook package archive codec', () => {
  it('exports deterministic bytes and imports exact in-memory contents', () => {
    const first = exportPlaybookPackageArchive(packageFiles())
    const second = exportPlaybookPackageArchive([...packageFiles()].reverse())
    expect(first.bytes).toEqual(second.bytes)
    expect(first.sha256).toBe(
      createHash('sha256').update(first.bytes).digest('hex'),
    )

    const imported = importPlaybookPackageArchive(first.bytes)
    expect(imported.files.map((file) => file.path)).toEqual([
      'playbook.yaml',
      'prompt.md',
    ])
    expect(Buffer.from(imported.files[0]!.content)).toEqual(manifest)
    expect(imported.files[1]!.content).toEqual(prompt)

    first.bytes.fill(0)
    expect(Buffer.from(first.files[0]!.content)).toEqual(manifest)
    expect(first.files[1]!.content).toEqual(prompt)
  })

  it('requires exactly one canonical file with the reserved manifest role', () => {
    expect(() =>
      exportPlaybookPackageArchive([
        { path: 'playbook.yaml', role: 'template', content: manifest },
      ]),
    ).toThrowError(
      expect.objectContaining({ code: 'playbook_archive_input_invalid' }),
    )
    expect(() =>
      exportPlaybookPackageArchive([
        { path: 'other.yaml', role: 'manifest', content: manifest },
      ]),
    ).toThrowError(
      expect.objectContaining({ code: 'playbook_archive_input_invalid' }),
    )
  })

  it.each([
    ['traversal', '../evil.yaml'],
    ['absolute', '/evil.yaml'],
    ['backslash', 'bad\\name.yaml'],
  ])('rejects %s paths on import', (_label, path) => {
    const hostile = encodeDeterministicZip([
      { path: 'playbook.yaml', bytes: manifest },
      { path, bytes: prompt },
    ])
    expect(errorCode(() => importPlaybookPackageArchive(hostile))).toBe(
      'playbook_archive_path_unsafe',
    )
  })

  it('rejects duplicate and portable case-colliding paths', () => {
    const duplicate = encodeDeterministicZip([
      { path: 'playbook.yaml', bytes: manifest },
      { path: 'playbook.yaml', bytes: manifest },
    ])
    const collision = encodeDeterministicZip([
      { path: 'playbook.yaml', bytes: manifest },
      { path: 'PLAYBOOK.YAML', bytes: manifest },
    ])
    for (const archive of [duplicate, collision]) {
      expect(errorCode(() => importPlaybookPackageArchive(archive))).toBe(
        'playbook_archive_invalid',
      )
    }
  })

  it('rejects symlinks, encryption, data descriptors, and compression methods outside store/deflate', () => {
    const created = exportPlaybookPackageArchive(packageFiles()).bytes
    const mutations: Buffer[] = []

    const symlink = Buffer.from(created)
    const symlinkEntry = locateEntries(symlink)[0]!
    symlink.writeUInt32LE(
      (0o120777 * 65_536) >>> 0,
      symlinkEntry.centralOffset + 38,
    )
    mutations.push(symlink)

    for (const flag of [0x0001, 0x0008]) {
      const hostile = Buffer.from(created)
      const entry = locateEntries(hostile)[0]!
      hostile.writeUInt16LE(0x0800 | flag, entry.localOffset + 6)
      hostile.writeUInt16LE(0x0800 | flag, entry.centralOffset + 8)
      mutations.push(hostile)
    }

    const unsupported = Buffer.from(created)
    const unsupportedEntry = locateEntries(unsupported)[0]!
    unsupported.writeUInt16LE(99, unsupportedEntry.localOffset + 8)
    unsupported.writeUInt16LE(99, unsupportedEntry.centralOffset + 10)
    mutations.push(unsupported)

    for (const archive of mutations) {
      expect(errorCode(() => importPlaybookPackageArchive(archive))).toBe(
        'playbook_archive_invalid',
      )
    }
  })

  it('rejects aliased or overlapping local data regions', () => {
    const aliased = Buffer.from(
      exportPlaybookPackageArchive(packageFiles()).bytes,
    )
    const aliasedEntries = locateEntries(aliased)
    aliased.writeUInt32LE(
      aliasedEntries[0]!.localOffset,
      aliasedEntries[1]!.centralOffset + 42,
    )
    expect(errorCode(() => importPlaybookPackageArchive(aliased))).toBe(
      'playbook_archive_invalid',
    )

    const embeddedHeader = Buffer.alloc(80)
    embeddedHeader.writeUInt32LE(0x04034b50, 0)
    const overlapping = Buffer.from(
      encodeDeterministicZip([
        { path: 'playbook.yaml', bytes: embeddedHeader },
        { path: 'prompt.md', bytes: prompt },
      ]),
    )
    const overlappingEntries = locateEntries(overlapping)
    overlapping.writeUInt32LE(
      overlappingEntries[0]!.dataOffset,
      overlappingEntries[1]!.centralOffset + 42,
    )
    expect(errorCode(() => importPlaybookPackageArchive(overlapping))).toBe(
      'playbook_archive_invalid',
    )
  })

  it('rejects CRC corruption and compressed, expanded, file, and count limit violations', () => {
    const created = exportPlaybookPackageArchive(packageFiles()).bytes
    const corrupted = Buffer.from(created)
    const corruptAt = locateEntries(corrupted)[0]!.dataOffset
    corrupted[corruptAt] = corrupted[corruptAt]! ^ 0xff
    expect(errorCode(() => importPlaybookPackageArchive(corrupted))).toBe(
      'playbook_archive_invalid',
    )

    const cases = [
      { maxArchiveBytes: created.byteLength - 1 },
      { maxExpandedBytes: 4 },
      { maxFileBytes: 4 },
      { maxFiles: 1 },
    ]
    for (const limits of cases) {
      expect(
        errorCode(() => importPlaybookPackageArchive(created, limits)),
      ).toBe('playbook_archive_limit')
    }
  })

  it('rejects declared expansion bombs before allocating their output', () => {
    const hostile = Buffer.from(
      exportPlaybookPackageArchive(packageFiles()).bytes,
    )
    const entry = locateEntries(hostile)[0]!
    hostile.writeUInt32LE(2 * 1024 * 1024, entry.localOffset + 22)
    hostile.writeUInt32LE(2 * 1024 * 1024, entry.centralOffset + 24)
    expect(errorCode(() => importPlaybookPackageArchive(hostile))).toBe(
      'playbook_archive_limit',
    )
  })
})
