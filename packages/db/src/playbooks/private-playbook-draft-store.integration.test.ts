import { createHash, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type {
  ValidatedPrivatePlaybookFile,
  ValidatedPrivatePlaybookPackage,
} from '@devrunbook/application'

import { closeDatabase, getSqlClient } from '../index'
import { DrizzlePrivatePlaybookDraftStore } from './private-playbook-draft-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

function file(
  path: string,
  text: string,
  role: ValidatedPrivatePlaybookFile['role'],
  overrides: Partial<ValidatedPrivatePlaybookFile> = {},
): ValidatedPrivatePlaybookFile {
  const content = Buffer.from(text)
  return {
    path,
    role,
    mediaType: 'text/plain',
    content,
    sizeBytes: content.byteLength,
    sha256: createHash('sha256').update(content).digest('hex'),
    digest: true,
    exportByDefault: true,
    ...overrides,
  }
}

function packageValue(
  suffix: string,
  lifecycle: ValidatedPrivatePlaybookPackage['lifecycle'] = 'draft',
): ValidatedPrivatePlaybookPackage {
  return {
    logicalId: `private-${suffix}`,
    slug: `private-${suffix}`,
    semanticVersion: '0.1.0',
    lifecycle,
    packageApiVersion: 'devrunbook.io/v1alpha1',
    title: `Private ${suffix}`,
    summary: `Private package ${suffix}`,
    category: 'Authoring',
    riskTier: 'moderate',
    packageJson: { kind: 'PlaybookPackage', suffix },
    templateText: `# ${suffix}\n`,
    contentDigest: createHash('sha256').update(suffix).digest('hex'),
    searchText: `Private ${suffix}\nAuthoring`,
    files: [
      file(
        'playbook.yaml',
        `kind: PlaybookPackage\n# ${suffix}\n`,
        'manifest',
        {
          mediaType: 'application/yaml',
        },
      ),
      file('prompt.md', `# ${suffix}\n`, 'template', {
        mediaType: 'text/x-private-prompt',
        digest: false,
        exportByDefault: false,
      }),
    ],
  }
}

describe.skipIf(!databaseIntegration)(
  'DrizzlePrivatePlaybookDraftStore integration',
  () => {
    const workspaceA = randomUUID()
    const workspaceB = randomUUID()
    const userId = randomUUID()
    const namespace = `private.${workspaceA}`
    const now = new Date('2026-07-27T12:00:00.000Z')
    let store: DrizzlePrivatePlaybookDraftStore

    beforeAll(async () => {
      const sql = getSqlClient()
      await sql`
        insert into users (
          id, email, display_name, password_hash, instance_role, status
        ) values (
          ${userId}, ${`private-draft-${userId}@example.invalid`},
          'Private draft integration', 'not-a-real-password-hash', 'user', 'active'
        )
      `
      await sql`
        insert into workspaces (id, name, type) values
          (${workspaceA}, 'Private draft integration A', 'team'),
          (${workspaceB}, 'Private draft integration B', 'team')
      `
      store = new DrizzlePrivatePlaybookDraftStore()
    })

    afterAll(async () => {
      const sql = getSqlClient()
      await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
      await sql`delete from users where id = ${userId}`
      await closeDatabase()
    })

    it('creates, scopes and atomically CAS-replaces the complete projection', async () => {
      const initialPackage = packageValue('initial')
      const created = await store.createDraft({
        workspaceId: workspaceA,
        createdBy: userId,
        namespace,
        package: initialPackage,
        now,
      })
      expect(created).toMatchObject({
        logicalId: initialPackage.logicalId,
        draftRevision: 1,
        draftDigest: initialPackage.contentDigest,
      })
      expect(created.files[1]).toMatchObject({
        path: 'prompt.md',
        mediaType: 'text/x-private-prompt',
        digest: false,
        exportByDefault: false,
      })
      await expect(
        store.findVersionForWorkspace(workspaceB, created.versionId),
      ).resolves.toBeNull()
      await expect(store.listDraftsForWorkspace(workspaceB)).resolves.toEqual(
        [],
      )

      const replacement = {
        ...packageValue('replacement', 'reviewed'),
        semanticVersion: '0.2.0',
        category: 'Operations',
        riskTier: 'high' as const,
      }
      const replaced = await store.replaceDraft({
        workspaceId: workspaceA,
        versionId: created.versionId,
        updatedBy: userId,
        expectedRevision: created.draftRevision,
        expectedDigest: created.draftDigest,
        package: replacement,
        now: new Date(now.getTime() + 60_000),
      })
      expect(replaced).toMatchObject({
        playbookId: created.playbookId,
        logicalId: replacement.logicalId,
        slug: replacement.slug,
        semanticVersion: '0.2.0',
        lifecycle: 'reviewed',
        category: 'Operations',
        riskTier: 'high',
        draftRevision: 2,
        draftDigest: replacement.contentDigest,
      })
      expect(Buffer.from(replaced!.files[1]!.content)).toEqual(
        Buffer.from('# replacement\n'),
      )
      await expect(
        store.replaceDraft({
          workspaceId: workspaceA,
          versionId: created.versionId,
          updatedBy: userId,
          expectedRevision: 1,
          expectedDigest: initialPackage.contentDigest,
          package: initialPackage,
          now,
        }),
      ).rejects.toMatchObject({ code: 'private_playbook_draft_conflict' })
      await expect(
        store.replaceDraft({
          workspaceId: workspaceB,
          versionId: created.versionId,
          updatedBy: userId,
          expectedRevision: 2,
          expectedDigest: replacement.contentDigest,
          package: replacement,
          now,
        }),
      ).resolves.toBeNull()
    })

    it('turns identity uniqueness violations into safe domain conflicts', async () => {
      const duplicate = packageValue('duplicate')
      await store.createDraft({
        workspaceId: workspaceA,
        createdBy: userId,
        namespace,
        package: duplicate,
        now,
      })
      await expect(
        store.createDraft({
          workspaceId: workspaceA,
          createdBy: userId,
          namespace,
          package: duplicate,
          now,
        }),
      ).rejects.toMatchObject({ code: 'private_playbook_draft_conflict' })
    })
  },
)
