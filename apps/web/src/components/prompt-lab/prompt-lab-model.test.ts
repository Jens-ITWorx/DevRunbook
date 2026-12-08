import { describe, expect, it } from 'vitest'

import type { PrivatePlaybookDraft } from '@devrunbook/application'

import {
  buildPromptLabEditorModel,
  privatePlaybookExportHref,
  privatePlaybookHref,
  sortPrivateDrafts,
  validationIssueHref,
} from './prompt-lab-model'

const bytes = (value: string) => new TextEncoder().encode(value)

function draft(
  overrides: Partial<PrivatePlaybookDraft> = {},
): PrivatePlaybookDraft {
  return {
    playbookId: 'playbook-1',
    versionId: 'version-1',
    logicalId: 'private-example',
    slug: 'private-example',
    semanticVersion: '1.0.0',
    title: 'Private example',
    summary: 'A safe private package.',
    category: 'Authoring',
    riskTier: 'low',
    lifecycle: 'draft',
    draftRevision: 1,
    draftDigest: 'a'.repeat(64),
    publishedAt: null,
    updatedAt: '2026-07-27T12:00:00.000Z',
    packageApiVersion: 'devrunbook.io/v1alpha1',
    packageJson: {},
    templateText: '# Mission\n',
    files: [
      {
        path: 'playbook.yaml',
        role: 'manifest',
        mediaType: 'application/yaml',
        content: bytes('kind: PlaybookPackage\n'),
        sizeBytes: 22,
        sha256: 'b'.repeat(64),
        digest: false,
        exportByDefault: true,
      },
      {
        path: 'prompt.md',
        role: 'template',
        mediaType: 'text/markdown',
        content: bytes('# Mission\n'),
        sizeBytes: 10,
        sha256: 'c'.repeat(64),
        digest: true,
        exportByDefault: true,
      },
    ],
    ...overrides,
  }
}

describe('Prompt Lab view model', () => {
  it('exposes safe encoded routes and a deterministic draft order', () => {
    expect(privatePlaybookHref('version/id')).toBe('/prompt-lab/version%2Fid')
    expect(privatePlaybookExportHref('version/id')).toBe(
      '/api/v1/private-playbooks/version%2Fid/export',
    )
    expect(
      sortPrivateDrafts([
        draft({ versionId: 'old', updatedAt: '2026-01-01T00:00:00.000Z' }),
        draft({ versionId: 'new' }),
      ]).map((item) => item.versionId),
    ).toEqual(['new', 'old'])
    expect(validationIssueHref('/apiVersion', 'prompt.md')).toBe(
      '#manifest-editor',
    )
    expect(validationIssueHref('/files/prompt.md', 'prompt.md')).toBe(
      '#template-editor',
    )
  })

  it('decodes text files and states honest publication blockers', () => {
    const model = buildPromptLabEditorModel(draft(), '"etag"')
    expect(model.manifest?.text).toBe('kind: PlaybookPackage\n')
    expect(model.template?.path).toBe('prompt.md')
    expect(model.canPublish).toBe(false)
    expect(model.publishBlockers).toEqual([
      'Add a declared changelog file before publication.',
    ])
  })

  it('does not decode opaque binary resources', () => {
    const model = buildPromptLabEditorModel(
      draft({
        lifecycle: 'reviewed',
        files: [
          ...draft().files,
          {
            path: 'CHANGELOG.md',
            role: 'changelog',
            mediaType: 'text/markdown',
            content: bytes('# Changes\n'),
            sizeBytes: 10,
            sha256: 'd'.repeat(64),
            digest: true,
            exportByDefault: true,
          },
          {
            path: 'assets/icon.bin',
            role: 'resource',
            mediaType: 'application/octet-stream',
            content: new Uint8Array([0xff]),
            sizeBytes: 1,
            sha256: 'e'.repeat(64),
            digest: true,
            exportByDefault: true,
          },
        ],
      }),
      '"etag"',
    )
    expect(model.files.at(-1)?.text).toBeNull()
    expect(model.canPublish).toBe(true)
  })

  it('compares scope, guardrail and validation contracts structurally', () => {
    const before = draft({
      semanticVersion: '1.0.0',
      packageJson: {
        spec: { guardrails: [{ id: 'safe' }], validation: { checks: [] } },
      },
    })
    const after = draft({
      semanticVersion: '1.1.0',
      packageJson: {
        spec: {
          compatibility: { repositoryRequired: true },
          guardrails: [{ id: 'safer' }],
          validation: { checks: [] },
        },
      },
    })
    const comparison = buildPromptLabEditorModel(
      after,
      '"etag"',
      before,
    ).comparison
    expect(comparison?.semanticVersion).toBe('1.0.0')
    expect(comparison?.changes).toEqual([
      expect.objectContaining({ area: 'scope', changed: true }),
      expect.objectContaining({ area: 'guardrails', changed: true }),
      expect.objectContaining({ area: 'validation', changed: false }),
    ])
  })
})
