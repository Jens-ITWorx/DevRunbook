import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import { DrizzleCompositionDraftStore } from './composition-draft-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

describe.skipIf(!databaseIntegration)(
  'DrizzleCompositionDraftStore integration',
  () => {
    const workspaceA = randomUUID()
    const workspaceB = randomUUID()
    const userId = randomUUID()
    let playbookVersionA: string
    let playbookVersionB: string
    let profileRevisionA: string
    let profileRevisionB: string
    let store: DrizzleCompositionDraftStore

    async function createPlaybookVersion(workspaceId: string, suffix: string) {
      const sql = getSqlClient()
      const [playbook] = await sql<{ id: string }[]>`
        insert into playbooks (
          workspace_id, logical_id, slug, namespace, source_type
        ) values (
          ${workspaceId}, ${`draft-${suffix}`}, ${`draft-${suffix}`},
          ${`private-${workspaceId}`}, 'private'
        ) returning id
      `
      const [version] = await sql<{ id: string }[]>`
        insert into playbook_versions (
          playbook_id, semantic_version, lifecycle, package_api_version,
          title, summary, category, risk_tier, package_json, template_text,
          content_digest, created_by
        ) values (
          ${playbook!.id}, '1.0.0', 'validated', 'devrunbook.io/v1alpha1',
          'Draft fixture', 'Draft fixture', 'testing', 'low', '{}'::jsonb,
          'fixture', ${'a'.repeat(64)}, ${userId}
        ) returning id
      `
      return version!.id
    }

    async function createProfileRevision(workspaceId: string, suffix: string) {
      const sql = getSqlClient()
      const [repository] = await sql<{ id: string }[]>`
        insert into repositories (workspace_id, display_name, source_type)
        values (${workspaceId}, ${`Draft repository ${suffix}`}, 'manual')
        returning id
      `
      const [revision] = await sql<{ id: string }[]>`
        insert into repository_profile_revisions (
          repository_id, revision_number, profile_json, content_digest, created_by
        ) values (
          ${repository!.id}, 1, '{}'::jsonb, ${'b'.repeat(64)}, ${userId}
        ) returning id
      `
      return revision!.id
    }

    beforeAll(async () => {
      const sql = getSqlClient()
      await sql`
        insert into users (
          id, email, display_name, password_hash, instance_role, status
        ) values (
          ${userId}, ${`draft-${userId}@example.invalid`}, 'Draft integration',
          'not-a-real-password-hash', 'user', 'active'
        )
      `
      await sql`
        insert into workspaces (id, name, type)
        values
          (${workspaceA}, 'Draft integration A', 'team'),
          (${workspaceB}, 'Draft integration B', 'team')
      `
      playbookVersionA = await createPlaybookVersion(workspaceA, randomUUID())
      playbookVersionB = await createPlaybookVersion(workspaceB, randomUUID())
      profileRevisionA = await createProfileRevision(workspaceA, 'A')
      profileRevisionB = await createProfileRevision(workspaceB, 'B')
      store = new DrizzleCompositionDraftStore()
    })

    afterAll(async () => {
      const sql = getSqlClient()
      await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
      await sql`delete from users where id = ${userId}`
      await closeDatabase()
    })

    it('creates only with same-workspace immutable references and scopes reads', async () => {
      const created = await store.create({
        workspaceId: workspaceA,
        createdBy: userId,
        playbookVersionId: playbookVersionA,
        repositoryProfileRevisionId: profileRevisionA,
        inputs: { request: 'Bounded change' },
        scopeOverrides: {},
        policyOverrides: { preserveTests: true },
        autonomyLevel: 'verify',
        workMode: 'execute',
        outputFormat: 'prompt',
        lastRenderDigest: null,
      })

      expect(created).toMatchObject({
        revision: 1,
        policyOverrides: { preserveTests: true },
      })
      await expect(
        store.findByIdForWorkspace(workspaceA, created!.id),
      ).resolves.toMatchObject({ id: created!.id })
      await expect(
        store.findByIdForWorkspace(workspaceB, created!.id),
      ).resolves.toBeNull()

      await expect(
        store.create({
          workspaceId: workspaceA,
          createdBy: userId,
          playbookVersionId: playbookVersionB,
          repositoryProfileRevisionId: null,
          inputs: {},
          scopeOverrides: {},
          policyOverrides: {},
          autonomyLevel: 'verify',
          workMode: 'execute',
          outputFormat: 'prompt',
          lastRenderDigest: null,
        }),
      ).resolves.toBeNull()
      await expect(
        store.create({
          workspaceId: workspaceA,
          createdBy: userId,
          playbookVersionId: playbookVersionA,
          repositoryProfileRevisionId: profileRevisionB,
          inputs: {},
          scopeOverrides: {},
          policyOverrides: {},
          autonomyLevel: 'verify',
          workMode: 'execute',
          outputFormat: 'prompt',
          lastRenderDigest: null,
        }),
      ).resolves.toBeNull()
    })

    it('serializes concurrent autosaves and preserves a monotonic revision', async () => {
      const created = await store.create({
        workspaceId: workspaceA,
        createdBy: userId,
        playbookVersionId: playbookVersionA,
        repositoryProfileRevisionId: null,
        inputs: { request: 'Before' },
        scopeOverrides: {},
        policyOverrides: {},
        autonomyLevel: 'verify',
        workMode: 'execute',
        outputFormat: 'prompt',
        lastRenderDigest: null,
      })
      const results = await Promise.allSettled([
        store.patchWithRevision({
          workspaceId: workspaceA,
          draftId: created!.id,
          expectedRevision: 1,
          inputs: { request: 'First writer' },
        }),
        store.patchWithRevision({
          workspaceId: workspaceA,
          draftId: created!.id,
          expectedRevision: 1,
          inputs: { request: 'Second writer' },
        }),
      ])

      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1)
      expect(
        results.filter((result) => result.status === 'rejected'),
      ).toHaveLength(1)
      const current = await store.findByIdForWorkspace(workspaceA, created!.id)
      expect(current?.revision).toBe(2)

      await expect(
        store.patchWithRevision({
          workspaceId: workspaceA,
          draftId: created!.id,
          expectedRevision: 2,
          inputs: current!.inputs,
        }),
      ).resolves.toMatchObject({ changed: false, draft: { revision: 2 } })
    })

    it('enforces digest and positive-revision checks in PostgreSQL', async () => {
      const sql = getSqlClient()
      await expect(sql`
        insert into composition_drafts (
          workspace_id, playbook_version_id, input_json, scope_override_json,
          policy_override_json, autonomy_level, work_mode, output_format,
          last_render_digest, revision, created_by
        ) values (
          ${workspaceA}, ${playbookVersionA}, '{}'::jsonb, '{}'::jsonb,
          '{}'::jsonb, 'verify', 'execute', 'prompt', 'INVALID', 0, ${userId}
        )
      `).rejects.toBeDefined()
    })
  },
)
