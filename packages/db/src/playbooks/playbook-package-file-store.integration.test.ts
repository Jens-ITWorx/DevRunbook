import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import {
  DrizzlePlaybookPackageFileStore,
  type PlaybookPackageFileInput,
} from './playbook-package-file-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

function packageFile(path: string, text: string): PlaybookPackageFileInput {
  const content = Buffer.from(text)
  return {
    path,
    role: path === 'prompt.md' ? 'template' : 'documentation',
    content,
    sizeBytes: content.byteLength,
    sha256: createHash('sha256').update(content).digest('hex'),
  }
}

describe.skipIf(!databaseIntegration)(
  'DrizzlePlaybookPackageFileStore integration',
  () => {
    const workspaceA = randomUUID()
    const workspaceB = randomUUID()
    const userId = randomUUID()
    const playbookId = randomUUID()
    const versionId = randomUUID()
    const initialDigest = 'a'.repeat(64)
    let store: DrizzlePlaybookPackageFileStore

    beforeAll(async () => {
      const sql = getSqlClient()
      await sql`
        insert into users (
          id, email, display_name, password_hash, instance_role, status
        ) values (
          ${userId}, ${`package-files-${userId}@example.invalid`},
          'Package file integration', 'not-a-real-password-hash', 'user', 'active'
        )
      `
      await sql`
        insert into workspaces (id, name, type) values
          (${workspaceA}, 'Package file integration A', 'team'),
          (${workspaceB}, 'Package file integration B', 'team')
      `
      await sql`
        insert into playbooks (
          id, workspace_id, logical_id, slug, namespace, source_type
        ) values (
          ${playbookId}, ${workspaceA}, ${randomUUID()}, ${`draft-${playbookId}`},
          ${`private-${workspaceA}`}, 'private'
        )
      `
      await sql`
        insert into playbook_versions (
          id, playbook_id, semantic_version, lifecycle, package_api_version,
          title, summary, category, risk_tier, package_json, template_text,
          content_digest, created_by
        ) values (
          ${versionId}, ${playbookId}, '1.0.0', 'draft',
          'devrunbook.io/v1alpha1', 'Draft', 'Draft', 'testing', 'low',
          '{}'::jsonb, '', ${initialDigest}, ${userId}
        )
      `
      store = new DrizzlePlaybookPackageFileStore()
    })

    afterAll(async () => {
      const sql = getSqlClient()
      await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
      await sql`delete from users where id = ${userId}`
      await closeDatabase()
    })

    it('atomically replaces a workspace-scoped draft inventory with CAS', async () => {
      const files = [
        packageFile('README.md', 'docs\n'),
        packageFile('prompt.md', 'prompt\n'),
      ]
      const draftDigest = 'b'.repeat(64)
      const replaced = await store.replaceDraftFiles({
        workspaceId: workspaceA,
        playbookVersionId: versionId,
        files,
        expected: { draftRevision: 1, draftDigest: initialDigest },
        draftDigest,
        draftValidation: {
          valid: false,
          issues: [{ path: 'playbook.yaml', line: 4, message: 'Required' }],
        },
      })
      expect(replaced).toMatchObject({ draftRevision: 2, draftDigest })
      expect(replaced?.files.map((item) => item.path)).toEqual([
        'README.md',
        'prompt.md',
      ])
      await expect(
        store.listForWorkspaceVersion(workspaceB, versionId),
      ).resolves.toBeNull()
      await expect(
        store.listForWorkspaceVersion(workspaceA, versionId),
      ).resolves.toHaveLength(2)

      await expect(
        store.replaceDraftFiles({
          workspaceId: workspaceA,
          playbookVersionId: versionId,
          files: [packageFile('prompt.md', 'stale\n')],
          expected: { draftRevision: 1, draftDigest: initialDigest },
          draftDigest: 'c'.repeat(64),
          draftValidation: { valid: true, issues: [] },
        }),
      ).rejects.toMatchObject({ code: 'playbook_draft_conflict' })
      await expect(
        store.listForWorkspaceVersion(workspaceA, versionId),
      ).resolves.toHaveLength(2)
    })

    it('enforces file integrity and published immutability inside PostgreSQL', async () => {
      const sql = getSqlClient()
      await expect(
        sql`
          insert into playbook_package_files (
            playbook_version_id, path, role, content, size_bytes, sha256
          ) values (
            ${versionId}, '../escape', 'resource', ${Buffer.from('x')}, 1,
            ${createHash('sha256').update('x').digest('hex')}
          )
        `,
      ).rejects.toBeDefined()

      await sql`
        update playbook_versions set published_at = now() where id = ${versionId}
      `
      await expect(
        sql`delete from playbook_package_files where playbook_version_id = ${versionId}`,
      ).rejects.toBeDefined()
      await expect(
        store.replaceDraftFiles({
          workspaceId: workspaceA,
          playbookVersionId: versionId,
          files: [],
          expected: { draftRevision: 2, draftDigest: 'b'.repeat(64) },
          draftDigest: 'd'.repeat(64),
          draftValidation: { valid: true, issues: [] },
        }),
      ).rejects.toMatchObject({ code: 'published_playbook_immutable' })
    })
  },
)
