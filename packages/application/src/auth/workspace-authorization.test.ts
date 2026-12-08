import { describe, expect, it } from 'vitest'
import {
  authorizeWorkspaceAction,
  type WorkspaceAuthorizationLookup,
  type WorkspaceAuthorizationRecord,
  type WorkspaceRole,
} from './workspace-authorization'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'

function record(
  workspaceRole: WorkspaceRole,
  overrides: Partial<WorkspaceAuthorizationRecord> = {},
): WorkspaceAuthorizationRecord {
  return {
    userId,
    instanceRole: 'user',
    workspaceId,
    workspaceRole,
    userStatus: 'active',
    ...overrides,
  }
}

class MemoryAuthorizationLookup implements WorkspaceAuthorizationLookup {
  calls: Array<{ userId: string; workspaceId: string }> = []

  constructor(readonly authorization: WorkspaceAuthorizationRecord | null) {}

  async findWorkspaceAuthorization(user: string, workspace: string) {
    this.calls.push({ userId: user, workspaceId: workspace })
    return this.authorization
  }
}

async function authorize(
  lookup: WorkspaceAuthorizationLookup,
  action: 'read' | 'write' | 'destructive',
) {
  return authorizeWorkspaceAction(lookup, {
    actor: { userId },
    workspaceId,
    action,
  })
}

function expectGenericDenial(promise: Promise<unknown>) {
  return expect(promise).rejects.toMatchObject({
    code: 'workspace_access_denied',
    message: 'Workspace access is not permitted',
    details: {},
  })
}

describe('authorizeWorkspaceAction', () => {
  it('rejects unauthenticated requests without querying workspace state', async () => {
    const lookup = new MemoryAuthorizationLookup(record('owner'))

    await expect(
      authorizeWorkspaceAction(lookup, {
        actor: null,
        workspaceId,
        action: 'read',
      }),
    ).rejects.toMatchObject({ code: 'authentication_required' })
    expect(lookup.calls).toEqual([])
  })

  it('uses the same denial for absent membership and cross-workspace substitution', async () => {
    await expectGenericDenial(
      authorize(new MemoryAuthorizationLookup(null), 'read'),
    )

    await expectGenericDenial(
      authorize(
        new MemoryAuthorizationLookup(
          record('owner', {
            workspaceId: '00000000-0000-4000-8000-000000000099',
          }),
        ),
        'read',
      ),
    )
  })

  it('allows viewer reads but denies viewer mutation', async () => {
    await expect(
      authorize(new MemoryAuthorizationLookup(record('viewer')), 'read'),
    ).resolves.toMatchObject({
      userId,
      workspaceId,
      workspaceRole: 'viewer',
    })
    await expectGenericDenial(
      authorize(new MemoryAuthorizationLookup(record('viewer')), 'write'),
    )
  })

  it('allows editor writes but not destructive actions', async () => {
    await expect(
      authorize(new MemoryAuthorizationLookup(record('editor')), 'write'),
    ).resolves.toMatchObject({ workspaceRole: 'editor' })
    await expectGenericDenial(
      authorize(new MemoryAuthorizationLookup(record('editor')), 'destructive'),
    )
  })

  it('allows owner destructive actions and returns a frozen application context', async () => {
    const context = await authorize(
      new MemoryAuthorizationLookup(
        record('owner', { instanceRole: 'instance_owner' }),
      ),
      'destructive',
    )

    expect(context).toEqual({
      userId,
      instanceRole: 'instance_owner',
      workspaceId,
      workspaceRole: 'owner',
    })
    expect(Object.isFrozen(context)).toBe(true)
  })

  it('does not grant an instance admin access without membership', async () => {
    // A lookup returns null when the user has no membership; instance role is
    // deliberately unavailable and cannot be used as an authorization bypass.
    await expectGenericDenial(
      authorize(new MemoryAuthorizationLookup(null), 'read'),
    )
  })

  it.each(['disabled', 'pending_deletion'] as const)(
    'denies %s users with the generic workspace error',
    async (userStatus) => {
      await expectGenericDenial(
        authorize(
          new MemoryAuthorizationLookup(record('owner', { userStatus })),
          'read',
        ),
      )
    },
  )
})
