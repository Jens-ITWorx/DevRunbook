import type { RepositoryProfileDraft } from '@devrunbook/application'
import {
  applyRepositoryProfileServerMetadata,
  type RepositoryProfile,
} from '@devrunbook/repository-intel'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import { DrizzleRepositoryStore } from './repository-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

function profile(name: string, revision = 1): RepositoryProfile {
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

describe.skipIf(!databaseIntegration)(
  'DrizzleRepositoryStore integration',
  () => {
    const workspaceA = randomUUID()
    const workspaceB = randomUUID()
    const userId = randomUUID()
    const missingUserId = randomUUID()
    let store: DrizzleRepositoryStore

    beforeAll(async () => {
      const sql = getSqlClient()
      await sql`
      insert into users (
        id, email, display_name, password_hash, instance_role, status
      ) values (
        ${userId}, ${`repository-${userId}@example.invalid`},
        'Repository integration', 'not-a-real-password-hash', 'user', 'active'
      )
    `
      await sql`
      insert into workspaces (id, name, type)
      values
        (${workspaceA}, 'Repository integration A', 'team'),
        (${workspaceB}, 'Repository integration B', 'team')
    `
      store = new DrizzleRepositoryStore()
    })

    afterAll(async () => {
      const sql = getSqlClient()
      await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
      await sql`delete from users where id = ${userId}`
      await closeDatabase()
    })

    it('creates identity plus revision atomically and scopes every read to workspace', async () => {
      const initial = profile('Scoped repository')
      const created = await store.createManualWithInitialProfile({
        workspaceId: workspaceA,
        createdBy: userId,
        displayName: 'Scoped repository',
        defaultBranch: 'main',
        initialProfile: initial,
      })

      await expect(
        store.findByIdForWorkspace(workspaceA, created.repository.id),
      ).resolves.toMatchObject({ currentProfileRevision: 1 })
      await expect(
        store.findByIdForWorkspace(workspaceB, created.repository.id),
      ).resolves.toBeNull()
      await expect(
        store.findCurrentProfileForWorkspace(workspaceB, created.repository.id),
      ).resolves.toBeNull()

      const sql = getSqlClient()
      const [beforeCrossWorkspaceAppend] = await sql<{ count: number }[]>`
        select count(*)::int as count from repository_profile_revisions
        where repository_id = ${created.repository.id}
      `
      await expect(
        store.appendImmutableRevision({
          workspaceId: workspaceB,
          repositoryId: created.repository.id,
          createdBy: userId,
          expected: {
            revision: 1,
            contentDigest: created.revision.contentDigest,
          },
          validatedDraft: draft(profile('Cross-workspace attempt')),
        }),
      ).resolves.toBeNull()
      const [afterCrossWorkspaceAppend] = await sql<{ count: number }[]>`
        select count(*)::int as count from repository_profile_revisions
        where repository_id = ${created.repository.id}
      `
      expect(afterCrossWorkspaceAppend?.count).toBe(
        beforeCrossWorkspaceAppend?.count,
      )

      const failedName = `rollback-${randomUUID()}`
      await expect(
        store.createManualWithInitialProfile({
          workspaceId: workspaceA,
          createdBy: missingUserId,
          displayName: failedName,
          defaultBranch: 'main',
          initialProfile: profile(failedName),
        }),
      ).rejects.toBeDefined()
      const [rolledBack] = await sql<{ count: number }[]>`
      select count(*)::int as count from repositories
      where workspace_id = ${workspaceA} and display_name = ${failedName}
    `
      expect(rolledBack?.count).toBe(0)
    })

    it('uses stable pagination and explicit source and archived filters', async () => {
      const first = await store.createManualWithInitialProfile({
        workspaceId: workspaceA,
        createdBy: userId,
        displayName: 'Page A',
        defaultBranch: 'main',
        initialProfile: profile('Page A'),
      })
      await store.createManualWithInitialProfile({
        workspaceId: workspaceA,
        createdBy: userId,
        displayName: 'Page B',
        defaultBranch: 'main',
        initialProfile: profile('Page B'),
      })
      const page = await store.listForWorkspace(workspaceA, {
        source: 'manual',
        archived: false,
        limit: 1,
      })
      expect(page.items).toHaveLength(1)
      expect(page.nextCursor).not.toBeNull()
      const next = await store.listForWorkspace(workspaceA, {
        source: 'manual',
        archived: false,
        cursor: page.nextCursor,
        limit: 100,
      })
      expect(next.items.map((item) => item.id)).not.toContain(page.items[0]?.id)

      const sql = getSqlClient()
      await sql`update repositories set archived = true where id = ${first.repository.id}`
      const archived = await store.listForWorkspace(workspaceA, {
        source: 'manual',
        archived: true,
      })
      expect(archived.items.map((item) => item.id)).toContain(
        first.repository.id,
      )
    })

    it('serializes equal ETags so one append wins and one conflicts', async () => {
      const initial = profile('Concurrent repository')
      const created = await store.createManualWithInitialProfile({
        workspaceId: workspaceA,
        createdBy: userId,
        displayName: 'Concurrent repository',
        defaultBranch: 'main',
        initialProfile: initial,
      })
      const request = {
        workspaceId: workspaceA,
        repositoryId: created.repository.id,
        createdBy: userId,
        expected: {
          revision: 1,
          contentDigest: created.revision.contentDigest,
        },
        validatedDraft: draft(profile('Concurrent repository renamed')),
      } as const
      const results = await Promise.allSettled([
        store.appendImmutableRevision(request),
        store.appendImmutableRevision(request),
      ])

      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1)
      expect(
        results.filter((result) => result.status === 'rejected'),
      ).toHaveLength(1)
      const current = await store.findCurrentProfileForWorkspace(
        workspaceA,
        created.repository.id,
      )
      expect(current?.revisionNumber).toBe(2)

      const noOp = await store.appendImmutableRevision({
        ...request,
        expected: { revision: 2, contentDigest: current!.contentDigest },
      })
      expect(noOp).toMatchObject({
        created: false,
        revision: { revisionNumber: 2 },
      })
    })

    it('never changes a generated run frozen with an earlier profile revision', async () => {
      const sql = getSqlClient()
      const initial = profile('Frozen run repository')
      const created = await store.createManualWithInitialProfile({
        workspaceId: workspaceA,
        createdBy: userId,
        displayName: 'Frozen run repository',
        defaultBranch: 'main',
        initialProfile: initial,
      })
      const identity = randomUUID()
      const slug = `profile-snapshot-${identity}`
      const [playbook] = await sql<{ id: string }[]>`
        insert into playbooks (
          workspace_id, logical_id, slug, namespace, source_type
        ) values (
          ${workspaceA}, ${identity}, ${slug}, ${`private-${workspaceA}`},
          'private'
        )
        returning id
      `
      const [version] = await sql<{ id: string }[]>`
        insert into playbook_versions (
          playbook_id, semantic_version, lifecycle, package_api_version,
          title, summary, category, risk_tier, package_json, template_text,
          content_digest, created_by
        ) values (
          ${playbook!.id}, '1.0.0', 'validated', 'devrunbook.io/v1alpha1',
          'Snapshot fixture', 'Snapshot fixture', 'testing', 'low',
          '{}'::jsonb, 'fixture', ${'c'.repeat(64)}, ${userId}
        )
        returning id
      `
      const [run] = await sql<{ id: string }[]>`
        insert into generated_runs (
          workspace_id, playbook_version_id, playbook_snapshot_json,
          repository_profile_snapshot_json, normalized_input_json,
          policy_snapshot_json, provenance_json, lint_result_json,
          rendered_prompt, render_digest, idempotency_key, generated_by
        ) values (
          ${workspaceA}, ${version!.id}, '{}'::jsonb,
          ${JSON.stringify(initial)}::jsonb,
          '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, '{}'::jsonb,
          'frozen prompt', ${'d'.repeat(64)}, ${randomUUID()}, ${userId}
        )
        returning id
      `
      const [before] = await sql<{ snapshot: RepositoryProfile }[]>`
        select repository_profile_snapshot_json as snapshot
        from generated_runs where id = ${run!.id}
      `

      await store.appendImmutableRevision({
        workspaceId: workspaceA,
        repositoryId: created.repository.id,
        createdBy: userId,
        expected: {
          revision: 1,
          contentDigest: created.revision.contentDigest,
        },
        validatedDraft: draft(profile('Renamed after frozen run')),
      })

      const [after] = await sql<{ snapshot: RepositoryProfile }[]>`
        select repository_profile_snapshot_json as snapshot
        from generated_runs where id = ${run!.id}
      `
      expect(after?.snapshot).toEqual(before?.snapshot)
      expect(after?.snapshot.metadata.revision).toBe(1)
      expect(after?.snapshot.metadata.contentDigest).toBe(
        created.revision.contentDigest,
      )
    })
  },
)
