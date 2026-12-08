import type {
  ActiveWorkspaceLookup,
  WorkspaceAuthorizationLookup,
  WorkspaceAuthorizationRecord,
} from '@devrunbook/application'
import { describe, expect, it, vi } from 'vitest'

import {
  resolveAuthenticatedWorkspaceContext,
  type AuthenticatedWorkspaceContextDependencies,
} from './authenticated-workspace-context'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'
const selectedWorkspaceId = '00000000-0000-4000-8000-000000000003'

function dependencies(
  sessionUserId: string | null,
  activeWorkspaceId: string | null,
  authorization: WorkspaceAuthorizationRecord | null,
): AuthenticatedWorkspaceContextDependencies {
  const activeWorkspaces: ActiveWorkspaceLookup = {
    findDeterministicActiveWorkspaceId: vi.fn(async () => activeWorkspaceId),
  }
  const lookup: WorkspaceAuthorizationLookup = {
    findWorkspaceAuthorization: vi.fn(async () => authorization),
  }
  return {
    sessions: { findSessionUserId: vi.fn(async () => sessionUserId) },
    activeWorkspaces,
    authorization: lookup,
  }
}

const record: WorkspaceAuthorizationRecord = {
  userId,
  workspaceId,
  userStatus: 'active',
  instanceRole: 'user',
  workspaceRole: 'viewer',
}

describe('resolveAuthenticatedWorkspaceContext', () => {
  it('resolves an active session through a deterministic membership and read policy', async () => {
    const context = dependencies(userId, workspaceId, record)

    await expect(
      resolveAuthenticatedWorkspaceContext(
        new Request('https://runbook.example.test/library'),
        context,
      ),
    ).resolves.toEqual({
      userId,
      workspaceId,
      instanceRole: 'user',
      workspaceRole: 'viewer',
    })
    expect(
      context.activeWorkspaces.findDeterministicActiveWorkspaceId,
    ).toHaveBeenCalledWith(userId)
    expect(
      context.authorization.findWorkspaceAuthorization,
    ).toHaveBeenCalledWith(userId, workspaceId)
  })

  it('returns an authentication boundary before querying memberships', async () => {
    const context = dependencies(null, workspaceId, record)

    await expect(
      resolveAuthenticatedWorkspaceContext(
        new Request('https://runbook.example.test/library'),
        context,
      ),
    ).rejects.toMatchObject({ code: 'authentication_required' })
    expect(
      context.activeWorkspaces.findDeterministicActiveWorkspaceId,
    ).not.toHaveBeenCalled()
  })

  it('uses an explicitly selected authorized workspace without exposing other memberships', async () => {
    const selectedRecord: WorkspaceAuthorizationRecord = {
      ...record,
      workspaceId: selectedWorkspaceId,
      workspaceRole: 'editor',
    }
    const context = dependencies(userId, workspaceId, selectedRecord)

    await expect(
      resolveAuthenticatedWorkspaceContext(
        new Request('https://runbook.example.test/library', {
          headers: { cookie: `devrunbook_workspace_id=${selectedWorkspaceId}` },
        }),
        context,
      ),
    ).resolves.toMatchObject({
      workspaceId: selectedWorkspaceId,
      workspaceRole: 'editor',
    })
    expect(
      context.activeWorkspaces.findDeterministicActiveWorkspaceId,
    ).not.toHaveBeenCalled()
  })

  it('falls back to the deterministic membership for a stale selection', async () => {
    const context = dependencies(userId, workspaceId, record)
    const authorization = vi.mocked(
      context.authorization.findWorkspaceAuthorization,
    )
    authorization.mockResolvedValueOnce(null).mockResolvedValueOnce(record)

    await expect(
      resolveAuthenticatedWorkspaceContext(
        new Request('https://runbook.example.test/library', {
          headers: { cookie: `devrunbook_workspace_id=${selectedWorkspaceId}` },
        }),
        context,
      ),
    ).resolves.toMatchObject({ workspaceId })
    expect(authorization).toHaveBeenNthCalledWith(
      1,
      userId,
      selectedWorkspaceId,
    )
    expect(authorization).toHaveBeenNthCalledWith(2, userId, workspaceId)
  })

  it.each([
    ['missing membership', null, null],
    ['stale authorization', workspaceId, null],
  ])('uses one safe denial for %s', async (_label, active, authorization) => {
    await expect(
      resolveAuthenticatedWorkspaceContext(
        new Request('https://runbook.example.test/library'),
        dependencies(userId, active, authorization),
      ),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
  })
})
