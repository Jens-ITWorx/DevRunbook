import { createHash } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import type { WorkspaceAuthorizationLookup } from '../auth/workspace-authorization'
import {
  createPrivatePlaybookDraft,
  formatPrivatePlaybookDraftEtag,
  getPrivatePlaybookDraft,
  updatePrivatePlaybookDraft,
  type PrivatePlaybookDraft,
  type PrivatePlaybookDraftDependencies,
  type ValidatedPrivatePlaybookPackage,
} from './private-playbook-drafts'

const workspaceId = '00000000-0000-4000-8000-000000000001'
const userId = '00000000-0000-4000-8000-000000000002'
const versionId = '00000000-0000-4000-8000-000000000003'
const playbookId = '00000000-0000-4000-8000-000000000004'
const actor = { userId }

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function packageValue(
  lifecycle: ValidatedPrivatePlaybookPackage['lifecycle'] = 'draft',
): ValidatedPrivatePlaybookPackage {
  const manifest = new TextEncoder().encode('kind: PlaybookPackage\n')
  const template = new TextEncoder().encode('# Mission\n')
  return {
    logicalId: 'private-example',
    slug: 'private-example',
    semanticVersion: '0.1.0',
    lifecycle,
    packageApiVersion: 'devrunbook.io/v1alpha1',
    title: 'Private example',
    summary: 'A private authoring example with governed validation.',
    category: 'Authoring',
    riskTier: 'low',
    packageJson: { kind: 'PlaybookPackage' },
    templateText: '# Mission\n',
    contentDigest: digest(`package-${lifecycle}`),
    searchText: 'Private example\nAuthoring',
    files: [
      {
        path: 'playbook.yaml',
        role: 'manifest',
        mediaType: 'application/yaml',
        content: manifest,
        sizeBytes: manifest.byteLength,
        sha256: createHash('sha256').update(manifest).digest('hex'),
        digest: true,
        exportByDefault: true,
      },
      {
        path: 'prompt.md',
        role: 'template',
        mediaType: 'text/markdown',
        content: template,
        sizeBytes: template.byteLength,
        sha256: createHash('sha256').update(template).digest('hex'),
        digest: true,
        exportByDefault: true,
      },
    ],
  }
}

function draft(
  lifecycle: ValidatedPrivatePlaybookPackage['lifecycle'] = 'draft',
): PrivatePlaybookDraft {
  const value = packageValue(lifecycle)
  return {
    playbookId,
    versionId,
    logicalId: value.logicalId,
    slug: value.slug,
    semanticVersion: value.semanticVersion,
    title: value.title,
    lifecycle,
    draftRevision: 1,
    draftDigest: value.contentDigest,
    publishedAt: null,
    updatedAt: '2026-07-27T12:00:00.000Z',
    packageApiVersion: value.packageApiVersion,
    summary: value.summary,
    category: value.category,
    riskTier: value.riskTier,
    packageJson: value.packageJson,
    templateText: value.templateText,
    files: value.files,
  }
}

function dependencies(role: 'viewer' | 'editor' = 'editor') {
  let current = draft()
  const authorization: WorkspaceAuthorizationLookup = {
    findWorkspaceAuthorization: vi.fn(async () => ({
      userId,
      instanceRole: 'user' as const,
      workspaceId,
      workspaceRole: role,
      userStatus: 'active' as const,
    })),
  }
  const value: PrivatePlaybookDraftDependencies = {
    authorization,
    now: () => new Date('2026-07-27T12:00:00.000Z'),
    store: {
      listDraftsForWorkspace: vi.fn(async () => [current]),
      findVersionForWorkspace: vi.fn(async (workspace, id) =>
        workspace === workspaceId && id === versionId ? current : null,
      ),
      createDraft: vi.fn(async (request) => {
        current = {
          ...draft(),
          logicalId: request.package.logicalId,
          slug: request.package.slug,
        }
        return current
      }),
      replaceDraft: vi.fn(async (request) => {
        if (
          request.expectedRevision !== current.draftRevision ||
          request.expectedDigest !== current.draftDigest
        ) {
          throw Object.assign(new Error('conflict'), {
            code: 'private_playbook_draft_conflict',
          })
        }
        current = {
          ...current,
          lifecycle: request.package.lifecycle,
          draftRevision: current.draftRevision + 1,
          draftDigest: request.package.contentDigest,
        }
        return current
      }),
    },
  }
  return value
}

describe('private playbook draft use cases', () => {
  it('creates a workspace-namespaced draft and returns a strong ETag', async () => {
    const deps = dependencies()
    const result = await createPrivatePlaybookDraft(deps, {
      actor,
      workspaceId,
      package: packageValue(),
    })
    expect(deps.store.createDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId,
        createdBy: userId,
        namespace: `private.${workspaceId}`,
      }),
    )
    expect(result.etag).toBe(
      formatPrivatePlaybookDraftEtag(1, packageValue().contentDigest),
    )
  })

  it('enforces editor authorization and draft lifecycle on create', async () => {
    await expect(
      createPrivatePlaybookDraft(dependencies('viewer'), {
        actor,
        workspaceId,
        package: packageValue(),
      }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
    await expect(
      createPrivatePlaybookDraft(dependencies(), {
        actor,
        workspaceId,
        package: packageValue('reviewed'),
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_package_invalid' })
  })

  it('loads only through workspace scope and advances CAS revision', async () => {
    const deps = dependencies()
    const before = await getPrivatePlaybookDraft(deps, {
      actor,
      workspaceId,
      versionId,
    })
    const updated = await updatePrivatePlaybookDraft(deps, {
      actor,
      workspaceId,
      versionId,
      expectedEtag: before.etag,
      package: packageValue('reviewed'),
    })
    expect(updated.draft.draftRevision).toBe(2)
    expect(updated.draft.lifecycle).toBe('reviewed')
    await expect(
      updatePrivatePlaybookDraft(deps, {
        actor,
        workspaceId,
        versionId,
        expectedEtag: before.etag,
        package: packageValue('reviewed'),
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_draft_conflict' })
  })

  it('rejects malformed ETags, unsafe paths and battle-tested self-claims', async () => {
    const deps = dependencies()
    await expect(
      updatePrivatePlaybookDraft(deps, {
        actor,
        workspaceId,
        versionId,
        expectedEtag: 'weak',
        package: packageValue(),
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_etag_invalid' })
    await expect(
      updatePrivatePlaybookDraft(deps, {
        actor,
        workspaceId,
        versionId,
        expectedEtag: formatPrivatePlaybookDraftEtag(
          1,
          packageValue().contentDigest,
        ),
        package: packageValue('battle-tested'),
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_package_invalid' })
    const unsafe = packageValue()
    await expect(
      createPrivatePlaybookDraft(deps, {
        actor,
        workspaceId,
        package: {
          ...unsafe,
          files: [
            unsafe.files[0]!,
            { ...unsafe.files[1]!, path: '../prompt.md' },
          ],
        },
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_package_invalid' })
  })
})
