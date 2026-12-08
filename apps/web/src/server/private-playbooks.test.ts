import { describe, expect, it, vi } from 'vitest'

import type {
  PrivatePlaybookDraft,
  PrivatePlaybookDraftDependencies,
} from '@devrunbook/application'
import type { ImportedPlaybookRecord } from '@devrunbook/content'

import {
  createPrivatePlaybookServer,
  packageFileForSemanticVersion,
} from './private-playbooks'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'
const actor = {
  userId,
  instanceRole: 'user' as const,
  workspaceId,
  workspaceRole: 'editor' as const,
}

function validated(): ImportedPlaybookRecord {
  return {
    logicalId: 'private-example',
    slug: 'private-example',
    namespace: 'builtin',
    sourceType: 'built_in',
    semanticVersion: '1.0.0',
    lifecycle: 'reviewed',
    packageApiVersion: 'devrunbook.io/v1alpha1',
    title: 'Private example',
    summary: 'Summary',
    category: 'Authoring',
    riskTier: 'low',
    packageJson: {
      kind: 'PlaybookPackage',
    } as ImportedPlaybookRecord['packageJson'],
    templateText: '# Mission\n',
    contentDigest: 'a'.repeat(64),
    searchProjection: {
      title: 'Private example',
      summary: 'Summary',
      category: 'Authoring',
      tags: [],
      problem: 'Problem',
      outcome: 'Outcome',
      stacks: [],
      searchText: 'Private example\nSummary',
    },
    files: [
      {
        path: 'prompt.md',
        role: 'template',
        content: '# Mission\n',
        sizeBytes: 10,
        sha256: 'b'.repeat(64),
        digest: true,
        exportByDefault: true,
      },
    ],
  }
}

function dependencies() {
  let current: PrivatePlaybookDraft | null = null
  const store: PrivatePlaybookDraftDependencies['store'] = {
    listDraftsForWorkspace: vi.fn(async () => (current ? [current] : [])),
    findVersionForWorkspace: vi.fn(async () => current),
    createDraft: vi.fn(async (request) => {
      current = {
        playbookId: '00000000-0000-4000-8000-000000000003',
        versionId: '00000000-0000-4000-8000-000000000004',
        logicalId: request.package.logicalId,
        slug: request.package.slug,
        semanticVersion: request.package.semanticVersion,
        title: request.package.title,
        lifecycle: request.package.lifecycle,
        draftRevision: 1,
        draftDigest: request.package.contentDigest,
        publishedAt: null,
        updatedAt: request.now.toISOString(),
        packageApiVersion: request.package.packageApiVersion,
        summary: request.package.summary,
        category: request.package.category,
        riskTier: request.package.riskTier,
        packageJson: request.package.packageJson,
        templateText: request.package.templateText,
        files: request.package.files,
      }
      return current
    }),
    replaceDraft: vi.fn(async (request) => {
      current = {
        ...current!,
        lifecycle: request.package.lifecycle,
        draftRevision: current!.draftRevision + 1,
      }
      return current
    }),
  }
  const publication = {
    findPublicationCandidate: vi.fn(async () => null),
    publishDraft: vi.fn(async () => null),
    createNextDraft: vi.fn(async () => null),
  }
  const quality = {
    attestReview: vi.fn(async () => true),
    upsertStaticCase: vi.fn(async () => 'case-row'),
    appendStaticResult: vi.fn(async () => 'result-row'),
  }
  return {
    store,
    publication,
    quality,
    authorization: {
      findWorkspaceAuthorization: vi.fn(async () => ({
        ...actor,
        userStatus: 'active' as const,
      })),
    },
    now: () => new Date('2026-07-27T12:00:00.000Z'),
    importArchive: vi.fn(() => ({
      sha256: 'c'.repeat(64),
      files: [
        {
          path: 'playbook.yaml',
          content: new TextEncoder().encode('kind: PlaybookPackage\n'),
        },
        {
          path: 'prompt.md',
          content: new TextEncoder().encode('# Mission\n'),
        },
      ],
    })),
    validateArchiveFiles: vi.fn(async () => validated()),
    validateFiles: vi.fn(async () => validated()),
    exportArchive: vi.fn(() => ({
      bytes: new Uint8Array([1, 2, 3]),
      sha256: 'd'.repeat(64),
      files: [],
    })),
  }
}

describe('private playbook archive server', () => {
  it('rewrites only the manifest version when cloning an immutable release', () => {
    const source = new TextEncoder().encode(
      'apiVersion: devrunbook.io/v1alpha1\nkind: Playbook\nmetadata:\n  id: private-example\n  version: 1.0.0\n',
    )
    expect(
      packageFileForSemanticVersion(source, 'manifest', '1.1.0'),
    ).toContain('version: 1.1.0')
    expect(
      packageFileForSemanticVersion(
        new TextEncoder().encode(
          'playbook:\n  slug: private-example\n  version: 1.0.0\n',
        ),
        'example',
        '1.1.0',
      ),
    ).toContain('version: 1.1.0')
    expect(
      packageFileForSemanticVersion(
        new TextEncoder().encode(
          'kind: EvaluationCase\nspec:\n  playbookVersion: 1.0.0\n',
        ),
        'evaluation',
        '1.1.0',
      ),
    ).toContain('playbookVersion: 1.1.0')
  })

  it('imports a validated package as an evidence-neutral draft', async () => {
    const deps = dependencies()
    const server = createPrivatePlaybookServer(deps)
    const result = await server.import(actor, new Uint8Array([1]))

    expect(result.draft.lifecycle).toBe('draft')
    expect(result.draft.files.map((file) => file.path)).toEqual([
      'playbook.yaml',
      'prompt.md',
    ])
    expect(result.archiveSha256).toBe('c'.repeat(64))
  })

  it('validates updates and exports the complete persisted file set', async () => {
    const deps = dependencies()
    const server = createPrivatePlaybookServer(deps)
    const imported = await server.import(actor, new Uint8Array([1]))
    const updated = await server.update(
      actor,
      imported.draft.versionId,
      imported.etag,
      new Uint8Array([2]),
    )
    expect(updated.draft.lifecycle).toBe('draft')

    await server.export(actor, imported.draft.versionId)
    expect(deps.exportArchive).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ path: 'playbook.yaml', role: 'manifest' }),
        expect.objectContaining({ path: 'prompt.md', role: 'template' }),
      ]),
    )
  })

  it('saves an editor file set through the same authoritative validator', async () => {
    const deps = dependencies()
    const server = createPrivatePlaybookServer(deps)
    const imported = await server.import(actor, new Uint8Array([1]))
    const result = await server.updateFiles(
      actor,
      imported.draft.versionId,
      imported.etag,
      [
        {
          path: 'playbook.yaml',
          role: 'manifest',
          content: 'kind: PlaybookPackage\n',
        },
        { path: 'prompt.md', role: 'template', content: '# Mission\n' },
      ],
    )

    expect(result.draft.draftRevision).toBe(2)
    expect(result.draft.lifecycle).toBe('draft')
    expect(result.packageDigest).toBe('a'.repeat(64))
    expect(deps.validateFiles).toHaveBeenCalledOnce()
  })
})
