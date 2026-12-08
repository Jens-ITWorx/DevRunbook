import {
  applyRepositoryProfileServerMetadata,
  type RepositoryProfile,
} from '@devrunbook/repository-intel'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import { DrizzleCompositionSourceReader } from './composition-source-reader'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

function profile(name: string): RepositoryProfile {
  return applyRepositoryProfileServerMetadata(
    {
      apiVersion: 'devrunbook.io/v1alpha1',
      kind: 'RepositoryProfile',
      metadata: { name, revision: 1, source: 'manual' },
      spec: {
        repositoryType: 'single-app',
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
    1,
  )
}

describe.skipIf(!databaseIntegration)(
  'DrizzleCompositionSourceReader integration',
  () => {
    const workspaceA = randomUUID()
    const workspaceB = randomUUID()
    const userId = randomUUID()
    const suffix = randomUUID()
    const builtInSlug = `composition-built-in-${suffix}`
    const privateSlug = `composition-private-${suffix}`
    const draftSlug = `composition-draft-${suffix}`
    let builtInPlaybookId: string
    let builtInVersionId: string
    let privateVersionId: string
    let profileRevisionId: string
    let corruptRevisionId: string
    let reader: DrizzleCompositionSourceReader

    async function insertPlaybook(input: {
      workspaceId: string | null
      slug: string
      source: 'built_in' | 'private'
      published: boolean
    }) {
      const sql = getSqlClient()
      const [playbook] = await sql<{ id: string }[]>`
        insert into playbooks (
          workspace_id, logical_id, slug, namespace, source_type
        ) values (
          ${input.workspaceId}, ${input.slug}, ${input.slug},
          ${input.source === 'built_in' ? 'devrunbook' : `private-${input.workspaceId}`},
          ${input.source}
        ) returning id
      `
      const manifest = {
        metadata: {
          slug: input.slug,
          version: '1.0.0',
          title: 'Composition source fixture',
        },
        spec: { intent: { outcome: 'Verify source visibility.' } },
      }
      const [version] = await sql<{ id: string }[]>`
        insert into playbook_versions (
          playbook_id, semantic_version, lifecycle, package_api_version,
          title, summary, category, risk_tier, package_json, template_text,
          content_digest, published_at, created_by
        ) values (
          ${playbook!.id}, '1.0.0', 'validated', 'devrunbook.io/v1alpha1',
          'Composition fixture', 'Composition fixture', 'testing', 'low',
          ${JSON.stringify(manifest)}::jsonb, '# Task', ${'a'.repeat(64)},
          ${input.published ? '2026-07-27T12:00:00.000Z' : null},
          ${userId}
        ) returning id
      `
      return { playbookId: playbook!.id, versionId: version!.id }
    }

    async function insertProfile(
      document: RepositoryProfile | object,
      digest: string,
    ) {
      const sql = getSqlClient()
      const [repository] = await sql<{ id: string }[]>`
        insert into repositories (workspace_id, display_name, source_type)
        values (${workspaceA}, ${`Composition repository ${randomUUID()}`}, 'manual')
        returning id
      `
      const [revision] = await sql<{ id: string }[]>`
        insert into repository_profile_revisions (
          repository_id, revision_number, profile_json, content_digest, created_by
        ) values (${repository!.id}, 1, ${JSON.stringify(document)}::jsonb, ${digest}, ${userId})
        returning id
      `
      return revision!.id
    }

    beforeAll(async () => {
      const sql = getSqlClient()
      await sql`
        insert into users (
          id, email, display_name, password_hash, instance_role, status
        ) values (
          ${userId}, ${`composition-source-${userId}@example.invalid`},
          'Composition source integration', 'not-a-real-password-hash',
          'user', 'active'
        )
      `
      await sql`
        insert into workspaces (id, name, type)
        values
          (${workspaceA}, 'Composition source A', 'team'),
          (${workspaceB}, 'Composition source B', 'team')
      `
      const builtIn = await insertPlaybook({
        workspaceId: null,
        slug: builtInSlug,
        source: 'built_in',
        published: true,
      })
      builtInPlaybookId = builtIn.playbookId
      builtInVersionId = builtIn.versionId
      privateVersionId = (
        await insertPlaybook({
          workspaceId: workspaceA,
          slug: privateSlug,
          source: 'private',
          published: true,
        })
      ).versionId
      await insertPlaybook({
        workspaceId: workspaceA,
        slug: draftSlug,
        source: 'private',
        published: false,
      })
      const validProfile = profile('Composition source profile')
      profileRevisionId = await insertProfile(
        validProfile,
        validProfile.metadata.contentDigest!,
      )
      corruptRevisionId = await insertProfile({}, 'b'.repeat(64))
      reader = new DrizzleCompositionSourceReader()
    })

    afterAll(async () => {
      const sql = getSqlClient()
      if (builtInPlaybookId) {
        await sql`delete from playbooks where id = ${builtInPlaybookId}`
      }
      await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
      await sql`delete from users where id = ${userId}`
      await closeDatabase()
    })

    it('shares built-ins but isolates exact private and unpublished versions', async () => {
      await expect(
        reader.findPublishedPlaybookVersion(workspaceA, builtInSlug, '1.0.0'),
      ).resolves.toMatchObject({ id: builtInVersionId, slug: builtInSlug })
      await expect(
        reader.findPublishedPlaybookVersion(workspaceB, builtInSlug, '1.0.0'),
      ).resolves.toMatchObject({ id: builtInVersionId })
      await expect(
        reader.findPublishedPlaybookVersion(workspaceA, privateSlug, '1.0.0'),
      ).resolves.toMatchObject({ id: privateVersionId })
      await expect(
        reader.findPublishedPlaybookVersion(workspaceB, privateSlug, '1.0.0'),
      ).resolves.toBeNull()
      await expect(
        reader.findPublishedPlaybookVersion(workspaceA, draftSlug, '1.0.0'),
      ).resolves.toBeNull()
    })

    it('resolves persisted version IDs without accepting cross-workspace IDs', async () => {
      await expect(
        reader.findPublishedPlaybookVersionById(workspaceA, privateVersionId),
      ).resolves.toMatchObject({ id: privateVersionId, slug: privateSlug })
      await expect(
        reader.findPublishedPlaybookVersionById(workspaceB, privateVersionId),
      ).resolves.toBeNull()
    })

    it('returns only workspace-owned profile revisions and validates their bytes', async () => {
      await expect(
        reader.findRepositoryProfileRevision(workspaceA, profileRevisionId),
      ).resolves.toMatchObject({ id: profileRevisionId, revisionNumber: 1 })
      await expect(
        reader.findRepositoryProfileRevision(workspaceB, profileRevisionId),
      ).resolves.toBeNull()
      await expect(
        reader.findRepositoryProfileRevision(workspaceA, corruptRevisionId),
      ).rejects.toThrow('failed integrity validation')
    })
  },
)
