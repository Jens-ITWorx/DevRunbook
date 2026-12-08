import { describe, expect, it, vi } from 'vitest'

import type {
  WorkspaceAuthorizationRecord,
  WorkspaceRole,
} from '../auth/workspace-authorization'
import {
  listGeneratedRuns,
  type GeneratedRunHistoryReader,
} from './list-generated-runs'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'

function authorization(role: WorkspaceRole): WorkspaceAuthorizationRecord {
  return {
    userId,
    workspaceId,
    workspaceRole: role,
    instanceRole: 'user',
    userStatus: 'active',
  }
}

function dependencies(
  role: WorkspaceRole = 'viewer',
  record: WorkspaceAuthorizationRecord | null = authorization(role),
) {
  const reader: GeneratedRunHistoryReader = {
    listForWorkspace: vi.fn(async () => ({ items: [], nextCursor: null })),
  }
  return {
    reader,
    workspaceAuthorization: {
      findWorkspaceAuthorization: vi.fn(async () => record),
    },
  }
}

describe('listGeneratedRuns', () => {
  it('rejects unauthenticated requests before reading history', async () => {
    const target = dependencies()
    await expect(
      listGeneratedRuns(target, { actor: null, workspaceId }),
    ).rejects.toMatchObject({ code: 'authentication_required' })
    expect(target.reader.listForWorkspace).not.toHaveBeenCalled()
  })

  it('conceals missing memberships including instance administrators', async () => {
    const target = dependencies('owner', null)
    await expect(
      listGeneratedRuns(target, { actor: { userId }, workspaceId }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
    expect(target.reader.listForWorkspace).not.toHaveBeenCalled()
  })

  it.each(['viewer', 'editor', 'owner'] as const)(
    'allows %s to read bounded workspace history',
    async (role) => {
      const target = dependencies(role)
      const query = {
        cursor: 'opaque',
        limit: 25,
        playbookSlug: 'bounded-change',
        repositoryId: '00000000-0000-4000-8000-000000000003',
      }
      await expect(
        listGeneratedRuns(target, {
          actor: { userId },
          workspaceId,
          query,
        }),
      ).resolves.toEqual({ items: [], nextCursor: null })
      expect(target.reader.listForWorkspace).toHaveBeenCalledWith(
        workspaceId,
        query,
      )
    },
  )
})
