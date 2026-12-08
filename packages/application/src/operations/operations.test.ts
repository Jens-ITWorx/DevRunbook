import { describe, expect, it, vi } from 'vitest'

import type { OperationsActor, OperationsStore } from './operations'
import {
  authorizeOperations,
  listOperationsAuditEvents,
  listOperationsJobs,
  retryOperationsJob,
} from './operations'

function actor(
  instanceRole: OperationsActor['instanceRole'],
  workspaceRole: OperationsActor['workspaceRole'],
): OperationsActor {
  return {
    userId: 'user-a',
    instanceRole,
    workspaceId: workspaceRole ? 'workspace-a' : null,
    workspaceRole,
  }
}

function store(): OperationsStore {
  return {
    listJobs: vi.fn(async () => ({ items: [], nextCursor: null })),
    findJob: vi.fn(async () => null),
    retryJob: vi.fn(async (): Promise<'retried'> => 'retried'),
    listAuditEvents: vi.fn(async () => ({ items: [], nextCursor: null })),
  }
}

describe('operations authorization', () => {
  it.each(['instance_owner', 'instance_admin'] as const)(
    'grants %s instance-wide read and retry without workspace membership',
    (role) => {
      expect(authorizeOperations(actor(role, null), 'read')).toEqual({
        kind: 'instance',
      })
      expect(authorizeOperations(actor(role, null), 'retry')).toEqual({
        kind: 'instance',
      })
    },
  )

  it.each(['editor', 'owner'] as const)(
    'scopes %s access to its workspace and permits retry',
    (role) => {
      expect(authorizeOperations(actor('user', role), 'read')).toEqual({
        kind: 'workspace',
        workspaceId: 'workspace-a',
      })
      expect(authorizeOperations(actor('user', role), 'retry')).toEqual({
        kind: 'workspace',
        workspaceId: 'workspace-a',
      })
    },
  )

  it('allows viewer reads but denies retry and cross-workspace audit filters', async () => {
    const target = store()
    await expect(
      listOperationsJobs(target, actor('user', 'viewer')),
    ).resolves.toBeDefined()
    await expect(
      retryOperationsJob(target, actor('user', 'viewer'), 'job-a'),
    ).rejects.toMatchObject({ code: 'operations_access_denied' })
    expect(() =>
      listOperationsAuditEvents(target, actor('user', 'viewer'), {
        workspaceId: 'workspace-b',
      }),
    ).toThrow('Operations access is not permitted')
  })

  it('denies an ordinary user without workspace membership', () => {
    expect(() => authorizeOperations(actor('user', null), 'read')).toThrow(
      'Operations access is not permitted',
    )
  })

  it('maps transactional retry outcomes to safe domain errors', async () => {
    const target = store()
    vi.mocked(target.retryJob).mockResolvedValueOnce('not-found')
    await expect(
      retryOperationsJob(target, actor('user', 'owner'), 'foreign-job'),
    ).rejects.toMatchObject({ code: 'operations_job_not_found' })
    vi.mocked(target.retryJob).mockResolvedValueOnce('not-retryable')
    await expect(
      retryOperationsJob(target, actor('user', 'owner'), 'running-job'),
    ).rejects.toMatchObject({ code: 'operations_job_not_retryable' })
  })
})
