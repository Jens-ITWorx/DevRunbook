import { describe, expect, it } from 'vitest'

import {
  formatArtifactSize,
  generatedArtifact,
  generatedTask,
} from './generated-task-view-model'

const artifact = {
  id: '00000000-0000-4000-8000-000000000501',
  type: 'run_pack_zip',
  filename: 'DevRunbook-example.zip',
  mediaType: 'application/zip',
  sizeBytes: 2048,
  sha256: 'a'.repeat(64),
  createdAt: '2026-07-27T12:00:00.000Z',
  expiresAt: null,
}

const run = {
  id: '00000000-0000-4000-8000-000000000401',
  playbookSlug: 'root-cause-bugfix',
  playbookVersion: '1.0.0',
  playbookDigest: 'b'.repeat(64),
  repositoryName: 'Example',
  repositoryProfileRevision: 2,
  repositoryProfileDigest: 'c'.repeat(64),
  workMode: 'execute',
  autonomyLevel: 'verify',
  renderDigest: 'd'.repeat(64),
  generatedAt: '2026-07-27T11:00:00.000Z',
  renderedPrompt: 'Exact\nbytes\n',
  snapshots: {},
  lintFindings: [],
  provenance: [],
  artifacts: [artifact],
}

describe('generated task export view model', () => {
  it('accepts complete immutable artifact metadata and run history', () => {
    expect(generatedArtifact(artifact)).toEqual(artifact)
    expect(generatedTask(run)?.artifacts).toEqual([artifact])
  })

  it('rejects malformed metadata instead of presenting unsafe downloads', () => {
    expect(generatedArtifact({ ...artifact, filename: undefined })).toBeNull()
    expect(generatedArtifact({ ...artifact, sizeBytes: -1 })).toBeNull()
    expect(generatedArtifact({ ...artifact, type: 'unknown' })).toBeNull()
    expect(
      generatedArtifact({ ...artifact, filename: '../unsafe.zip' }),
    ).toBeNull()
    expect(
      generatedArtifact({ ...artifact, sha256: 'not-a-digest' }),
    ).toBeNull()
    expect(
      generatedTask({ ...run, artifacts: [{ ...artifact, id: null }] }),
    ).toBeNull()
  })

  it('formats bounded artifact sizes without locale-dependent output', () => {
    expect(formatArtifactSize(12)).toBe('12 B')
    expect(formatArtifactSize(2048)).toBe('2.0 KiB')
    expect(formatArtifactSize(2 * 1024 * 1024)).toBe('2.0 MiB')
  })
})
