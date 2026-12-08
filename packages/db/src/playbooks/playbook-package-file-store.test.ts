import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import {
  MAX_PLAYBOOK_PACKAGE_FILE_BYTES,
  validatePlaybookPackageFiles,
  type PlaybookPackageFileInput,
} from './playbook-package-file-store'

function file(
  path = 'prompt.md',
  content = Buffer.from('prompt\n'),
): PlaybookPackageFileInput {
  return {
    path,
    role: 'template',
    content,
    sizeBytes: content.byteLength,
    sha256: createHash('sha256').update(content).digest('hex'),
  }
}

describe('playbook package file validation', () => {
  it('accepts normalized content with an exact byte count and digest', () => {
    expect(() =>
      validatePlaybookPackageFiles([
        file(),
        { ...file('playbook.yaml'), role: 'manifest' },
      ]),
    ).not.toThrow()
  })

  it.each([
    '../secret',
    '/absolute',
    'nested//file',
    'nested/./file',
    'nested\\file',
    ' prompt.md',
    'cafe\u0301.md',
  ])('rejects unsafe or non-normalized path %s', (path) => {
    expect(() => validatePlaybookPackageFiles([file(path)])).toThrowError(
      expect.objectContaining({ code: 'playbook_package_file_invalid' }),
    )
  })

  it('rejects duplicate paths regardless of role', () => {
    expect(() =>
      validatePlaybookPackageFiles([
        file(),
        { ...file(), role: 'documentation' },
      ]),
    ).toThrowError(
      expect.objectContaining({ code: 'playbook_package_file_invalid' }),
    )
  })

  it('rejects mismatched sizes, digests, unsupported roles and oversized files', () => {
    const valid = file()
    for (const invalid of [
      { ...valid, sizeBytes: valid.sizeBytes + 1 },
      { ...valid, sha256: 'A'.repeat(64) },
      { ...valid, role: 'executable' as never },
      {
        ...valid,
        content: Buffer.alloc(MAX_PLAYBOOK_PACKAGE_FILE_BYTES + 1),
        sizeBytes: MAX_PLAYBOOK_PACKAGE_FILE_BYTES + 1,
      },
    ]) {
      expect(() => validatePlaybookPackageFiles([invalid])).toThrowError(
        expect.objectContaining({ code: 'playbook_package_file_invalid' }),
      )
    }
  })
})
