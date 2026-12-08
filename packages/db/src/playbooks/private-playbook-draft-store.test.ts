import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import { DrizzlePrivatePlaybookDraftStore } from './private-playbook-draft-store'

const createdAt = new Date('2026-07-27T10:00:00.000Z')
const changedAt = new Date('2026-07-27T11:00:00.000Z')
const playbook = {
  id: '00000000-0000-4000-8000-000000000001',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  logicalId: 'private-example',
  slug: 'private-example',
  namespace: 'private.workspace',
  sourceType: 'private',
  createdAt,
  updatedAt: createdAt,
}
const version = {
  id: '00000000-0000-4000-8000-000000000003',
  playbookId: playbook.id,
  semanticVersion: '0.1.0',
  lifecycle: 'draft',
  packageApiVersion: 'devrunbook.io/v1alpha1',
  title: 'Private example',
  summary: 'Summary',
  category: 'Authoring',
  riskTier: 'low',
  packageJson: { kind: 'PlaybookPackage' },
  templateText: '# Prompt\n',
  contentDigest: 'a'.repeat(64),
  draftRevision: 2,
  draftDigest: 'b'.repeat(64),
  draftValidationJson: {
    valid: true,
    issues: [],
    persistence: {
      privatePackageFileMetadata: {
        'prompt.md': {
          mediaType: 'text/x-devrunbook',
          digest: false,
          exportByDefault: false,
        },
      },
    },
  },
  searchDocument: null,
  publishedAt: null,
  supersedesVersionId: null,
  createdBy: '00000000-0000-4000-8000-000000000004',
  createdAt,
}
const file = {
  id: '00000000-0000-4000-8000-000000000005',
  playbookVersionId: version.id,
  path: 'prompt.md',
  role: 'template',
  content: Buffer.from('# Prompt\n'),
  sizeBytes: 9,
  sha256: 'c'.repeat(64),
  createdAt: changedAt,
}

describe('DrizzlePrivatePlaybookDraftStore', () => {
  it('maps workspace summaries without exposing package bytes', async () => {
    const query = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn(async () => [{ playbook, version }]),
    }
    const store = new DrizzlePrivatePlaybookDraftStore({
      select: vi.fn(() => query),
    } as never)

    await expect(
      store.listDraftsForWorkspace(playbook.workspaceId),
    ).resolves.toEqual([
      {
        playbookId: playbook.id,
        versionId: version.id,
        slug: playbook.slug,
        semanticVersion: version.semanticVersion,
        title: version.title,
        lifecycle: 'draft',
        draftRevision: 2,
        draftDigest: version.draftDigest,
        publishedAt: null,
        updatedAt: createdAt.toISOString(),
      },
    ])
  })

  it('restores exact bytes and namespaced file metadata', async () => {
    const versionQuery = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => [{ playbook, version }]),
    }
    const fileQuery = {
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn(async () => [file]),
    }
    const select = vi
      .fn()
      .mockReturnValueOnce(versionQuery)
      .mockReturnValueOnce(fileQuery)
    const store = new DrizzlePrivatePlaybookDraftStore({ select } as never)

    const found = await store.findVersionForWorkspace(
      playbook.workspaceId,
      version.id,
    )
    expect(found).toMatchObject({
      logicalId: playbook.logicalId,
      draftRevision: 2,
      updatedAt: changedAt.toISOString(),
    })
    expect(found?.files[0]).toMatchObject({
      path: 'prompt.md',
      mediaType: 'text/x-devrunbook',
      digest: false,
      exportByDefault: false,
    })
    expect(Buffer.from(found!.files[0]!.content)).toEqual(file.content)
  })

  it('returns null before querying files when the workspace projection is absent', async () => {
    const query = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => []),
    }
    const select = vi.fn(() => query)
    const store = new DrizzlePrivatePlaybookDraftStore({ select } as never)
    await expect(
      store.findVersionForWorkspace(playbook.workspaceId, version.id),
    ).resolves.toBeNull()
    expect(select).toHaveBeenCalledTimes(1)
  })

  it('rejects published mutation before issuing an update', async () => {
    const query = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      for: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => [
        {
          playbook,
          version: { ...version, publishedAt: changedAt },
        },
      ]),
    }
    const transaction = {
      select: vi.fn(() => query),
      update: vi.fn(),
    }
    const database = {
      transaction: vi.fn(
        async (operation: (value: typeof transaction) => unknown) =>
          operation(transaction),
      ),
    }
    const content = Buffer.from('# Prompt\n')
    const store = new DrizzlePrivatePlaybookDraftStore(database as never)
    await expect(
      store.replaceDraft({
        workspaceId: playbook.workspaceId,
        versionId: version.id,
        updatedBy: version.createdBy,
        expectedRevision: version.draftRevision,
        expectedDigest: version.draftDigest,
        now: changedAt,
        package: {
          logicalId: playbook.logicalId,
          slug: playbook.slug,
          semanticVersion: version.semanticVersion,
          lifecycle: 'reviewed',
          packageApiVersion: version.packageApiVersion,
          title: version.title,
          summary: version.summary,
          category: version.category,
          riskTier: 'low',
          packageJson: version.packageJson,
          templateText: version.templateText,
          contentDigest: version.contentDigest,
          searchText: version.title,
          files: [
            {
              path: 'prompt.md',
              role: 'template',
              mediaType: 'text/markdown',
              content,
              sizeBytes: content.byteLength,
              sha256: createHash('sha256').update(content).digest('hex'),
              digest: true,
              exportByDefault: true,
            },
          ],
        },
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_published_immutable' })
    expect(transaction.update).not.toHaveBeenCalled()
  })
})
