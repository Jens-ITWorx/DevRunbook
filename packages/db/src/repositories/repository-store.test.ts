import type {
  RepositoryProfileDraft,
  RepositoryProfileRevision,
} from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import {
  applyRepositoryProfileServerMetadata,
  type RepositoryProfile,
} from '@devrunbook/repository-intel'
import { describe, expect, it, vi } from 'vitest'

import {
  buildRepositorySummaryQuery,
  decodeRepositoryCursor,
  DrizzleRepositoryStore,
  encodeRepositoryCursor,
  mapRepositorySummaryRow,
  type RepositoryProfileTransaction,
  type RepositoryProfileTransactionRunner,
} from './repository-store'
import { closeDatabase, getDatabase } from '../index'

const workspaceId = '00000000-0000-4000-8000-000000000001'
const repositoryId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'

function profile(name = 'Example', revision = 1): RepositoryProfile {
  return applyRepositoryProfileServerMetadata(
    {
      apiVersion: 'devrunbook.io/v1alpha1',
      kind: 'RepositoryProfile',
      metadata: { name, revision, source: 'manual' },
      spec: {
        repositoryType: 'single-app',
        defaultBranch: 'main',
        stack: {
          languages: ['TypeScript'],
          frameworks: [],
          packageManagers: ['pnpm'],
          databases: ['PostgreSQL'],
          deploymentTypes: ['Docker'],
          testFrameworks: ['Vitest'],
        },
        commands: [],
        paths: {
          applicationRoots: ['apps/web'],
          testRoots: ['tests'],
          documentationRoots: ['docs'],
          generated: ['dist'],
          protected: ['runtime'],
          excluded: ['node_modules'],
        },
        policies: {
          preserveBackwardCompatibility: true,
          newDependencies: 'justify',
          gitWrite: 'none',
          migrations: 'reversible-only',
          documentationRequired: true,
          networkAccess: 'forbidden',
          productionDataAccess: 'forbidden',
        },
      },
    },
    revision,
  )
}

function draft(document: RepositoryProfile): RepositoryProfileDraft {
  const metadata = { ...document.metadata } as Record<string, unknown>
  delete metadata.revision
  delete metadata.contentDigest
  return {
    ...document,
    metadata: metadata as RepositoryProfileDraft['metadata'],
  }
}

function revision(document: RepositoryProfile): RepositoryProfileRevision {
  return {
    id: '00000000-0000-4000-8000-000000000004',
    repositoryId,
    revisionNumber: document.metadata.revision,
    profile: document,
    contentDigest: document.metadata.contentDigest!,
    createdBy: userId,
    createdAt: '2026-07-27T12:00:00.000Z',
  }
}

class Runner implements RepositoryProfileTransactionRunner {
  constructor(readonly transaction: RepositoryProfileTransaction) {}
  run<T>(
    work: (transaction: RepositoryProfileTransaction) => Promise<T>,
  ): Promise<T> {
    return work(this.transaction)
  }
}

function transaction(current: RepositoryProfileRevision) {
  return {
    insertManualIdentity: vi.fn(),
    insertRevision: vi.fn(async (input) => revision(input.profile)),
    lockIdentityForWorkspace: vi.fn(async () => ({
      id: repositoryId,
      archived: false,
    })),
    findCurrentRevision: vi.fn(async () => current),
    updateIdentityFromProfile: vi.fn(async () => undefined),
  } satisfies RepositoryProfileTransaction
}

function storeWith(tx: RepositoryProfileTransaction) {
  return new DrizzleRepositoryStore(
    {} as never,
    new Runner(tx),
    () => new Date('2026-07-27T13:00:00.000Z'),
  )
}

describe('repository cursor', () => {
  it('normalizes PostgreSQL aggregate timestamp strings in repository summaries', () => {
    expect(
      mapRepositorySummaryRow({
        id: repositoryId,
        displayName: 'Imported service',
        sourceType: 'gitea',
        defaultBranch: 'main',
        archived: false,
        currentProfileRevision: 1,
        lastSnapshotAt: '2026-07-27T11:07:00.000Z',
        createdAt: new Date('2026-07-27T11:00:00.000Z'),
        updatedAt: new Date('2026-07-27T11:07:00.000Z'),
      }),
    ).toMatchObject({ lastSnapshotAt: '2026-07-27T11:07:00.000Z' })
  })

  it('round-trips the stable updated_at/id tuple', () => {
    const value = {
      updatedAt: '2026-07-27T12:00:00.000Z',
      id: repositoryId,
    }
    expect(decodeRepositoryCursor(encodeRepositoryCursor(value))).toEqual(value)
  })

  it.each(['', 'not-json', Buffer.from('{}').toString('base64url')])(
    'rejects malformed cursor %s',
    (value) => {
      expect(() => decodeRepositoryCursor(value)).toThrow(DomainError)
    },
  )
})

describe('repository summary query', () => {
  it('qualifies the outer repository in correlated revision lookups', async () => {
    const query = buildRepositorySummaryQuery(
      getDatabase('postgresql://unused:unused@127.0.0.1:1/unused'),
      workspaceId,
      repositoryId,
    ).toSQL().sql

    expect(query).toContain(
      '"repository_profile_revisions"."repository_id" = "summary_repositories"."id"',
    )
    expect(query).toContain(
      '"repository_snapshots"."repository_id" = "summary_repositories"."id"',
    )
    await closeDatabase()
  })
})

describe('DrizzleRepositoryStore immutable revision orchestration', () => {
  it('returns the current revision for a semantic no-op without writing', async () => {
    const current = revision(profile())
    const tx = transaction(current)
    const result = await storeWith(tx).appendImmutableRevision({
      workspaceId,
      repositoryId,
      createdBy: userId,
      expected: { revision: 1, contentDigest: current.contentDigest },
      validatedDraft: draft(current.profile),
    })

    expect(result).toEqual({ revision: current, created: false })
    expect(tx.insertRevision).not.toHaveBeenCalled()
    expect(tx.updateIdentityFromProfile).not.toHaveBeenCalled()
  })

  it('allocates one contiguous server-owned revision and updates identity', async () => {
    const current = revision(profile())
    const tx = transaction(current)
    const result = await storeWith(tx).appendImmutableRevision({
      workspaceId,
      repositoryId,
      createdBy: userId,
      expected: { revision: 1, contentDigest: current.contentDigest },
      validatedDraft: draft(profile('Renamed')),
    })

    expect(result?.created).toBe(true)
    expect(result?.revision.revisionNumber).toBe(2)
    expect(result?.revision.profile.metadata.revision).toBe(2)
    expect(result?.revision.contentDigest).toMatch(/^[a-f0-9]{64}$/u)
    expect(tx.insertRevision).toHaveBeenCalledWith(
      expect.objectContaining({
        repositoryId,
        revisionNumber: 2,
        createdBy: userId,
      }),
    )
    expect(tx.updateIdentityFromProfile).toHaveBeenCalledOnce()
  })

  it('checks the exact strong ETag before no-op detection', async () => {
    const current = revision(profile())
    const tx = transaction(current)
    await expect(
      storeWith(tx).appendImmutableRevision({
        workspaceId,
        repositoryId,
        createdBy: userId,
        expected: { revision: 1, contentDigest: 'f'.repeat(64) },
        validatedDraft: draft(current.profile),
      }),
    ).rejects.toMatchObject({
      code: 'repository_profile_conflict',
      details: {
        currentRevision: 1,
        currentEtag: `"profile:1:${current.contentDigest}"`,
        recovery: 'reload-and-review',
      },
    })
    expect(tx.insertRevision).not.toHaveBeenCalled()
  })

  it('keeps current lookup and identity update workspace-scoped', async () => {
    const current = revision(profile())
    const tx = transaction(current)
    await storeWith(tx).appendImmutableRevision({
      workspaceId,
      repositoryId,
      createdBy: userId,
      expected: { revision: 1, contentDigest: current.contentDigest },
      validatedDraft: draft(profile('Renamed')),
    })
    expect(tx.findCurrentRevision).toHaveBeenCalledWith(
      workspaceId,
      repositoryId,
    )
    expect(tx.updateIdentityFromProfile).toHaveBeenCalledWith(
      workspaceId,
      repositoryId,
      expect.anything(),
      new Date('2026-07-27T13:00:00.000Z'),
    )
  })

  it('rejects initial profiles whose declared digest does not match content', () => {
    const initial = profile()
    expect(() =>
      storeWith(transaction(revision(initial))).createManualWithInitialProfile({
        workspaceId,
        createdBy: userId,
        displayName: 'Tampered',
        defaultBranch: 'main',
        initialProfile: {
          ...initial,
          metadata: { ...initial.metadata, name: 'Tampered' },
        },
      }),
    ).toThrowError(DomainError)
  })

  it('returns null for missing, cross-workspace, or archived identities', async () => {
    const current = revision(profile())
    for (const identity of [null, { id: repositoryId, archived: true }]) {
      const tx = transaction(current)
      tx.lockIdentityForWorkspace.mockResolvedValueOnce(identity!)
      await expect(
        storeWith(tx).appendImmutableRevision({
          workspaceId,
          repositoryId,
          createdBy: userId,
          expected: { revision: 1, contentDigest: current.contentDigest },
          validatedDraft: draft(current.profile),
        }),
      ).resolves.toBeNull()
      expect(tx.findCurrentRevision).not.toHaveBeenCalled()
    }
  })
})
