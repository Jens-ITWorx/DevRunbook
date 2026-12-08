import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import { DrizzlePlaybookCollectionStore } from './playbook-collection-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

describe.skipIf(!databaseIntegration)(
  'DrizzlePlaybookCollectionStore integration',
  () => {
    const workspaceA = randomUUID()
    const workspaceB = randomUUID()
    const creatorA = randomUUID()
    const creatorB = randomUUID()
    const builtInPlaybookId = randomUUID()
    const workspaceAPlaybookId = randomUUID()
    const workspaceBPlaybookId = randomUUID()
    let store: DrizzlePlaybookCollectionStore

    beforeAll(async () => {
      const sql = getSqlClient()
      await sql`
        insert into users (
          id, email, display_name, password_hash, instance_role, status
        ) values
          (${creatorA}, ${`collections-a-${creatorA}@example.invalid`}, 'A', 'fixture', 'user', 'active'),
          (${creatorB}, ${`collections-b-${creatorB}@example.invalid`}, 'B', 'fixture', 'user', 'active')
      `
      await sql`
        insert into workspaces (id, name, type) values
          (${workspaceA}, 'Collections A', 'team'),
          (${workspaceB}, 'Collections B', 'team')
      `
      await sql`
        insert into playbooks (
          id, workspace_id, logical_id, slug, namespace, source_type
        ) values
          (${builtInPlaybookId}, null, ${randomUUID()}, ${`collections-built-in-${builtInPlaybookId}`}, 'builtin', 'built_in'),
          (${workspaceAPlaybookId}, ${workspaceA}, ${randomUUID()}, ${`collections-a-${workspaceAPlaybookId}`}, ${`private-${workspaceA}`}, 'private'),
          (${workspaceBPlaybookId}, ${workspaceB}, ${randomUUID()}, ${`collections-b-${workspaceBPlaybookId}`}, ${`private-${workspaceB}`}, 'private')
      `
      store = new DrizzlePlaybookCollectionStore()
    })

    afterAll(async () => {
      const sql = getSqlClient()
      await sql`delete from playbooks where id in (${builtInPlaybookId}, ${workspaceAPlaybookId}, ${workspaceBPlaybookId})`
      await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
      await sql`delete from users where id in (${creatorA}, ${creatorB})`
      await closeDatabase()
    })

    it('keeps names and lists personal within a shared workspace', async () => {
      const first = await store.create({
        workspaceId: workspaceA,
        createdBy: creatorA,
        name: 'Release checks',
        description: 'A owned',
      })
      const second = await store.create({
        workspaceId: workspaceA,
        createdBy: creatorB,
        name: 'Release checks',
        description: 'B owned',
      })
      expect(first).not.toBe('duplicate')
      expect(second).not.toBe('duplicate')
      await expect(
        store.create({
          workspaceId: workspaceA,
          createdBy: creatorA,
          name: 'Release checks',
          description: 'duplicate',
        }),
      ).resolves.toBe('duplicate')

      const listed = await store.list({
        workspaceId: workspaceA,
        createdBy: creatorA,
      })
      expect(listed).toHaveLength(1)
      expect(listed[0]).toMatchObject({
        name: 'Release checks',
        description: 'A owned',
        itemCount: 0,
        playbookIds: [],
      })
    })

    it('adds accessible targets idempotently and blocks substitutions', async () => {
      const [collection] = await store.list({
        workspaceId: workspaceA,
        createdBy: creatorA,
      })
      expect(collection).toBeDefined()

      for (const playbookId of [builtInPlaybookId, workspaceAPlaybookId]) {
        await expect(
          store.mutateItem({
            workspaceId: workspaceA,
            createdBy: creatorA,
            collectionId: collection!.id,
            playbookId,
            mutation: 'add',
          }),
        ).resolves.toBe(true)
      }
      await store.mutateItem({
        workspaceId: workspaceA,
        createdBy: creatorA,
        collectionId: collection!.id,
        playbookId: builtInPlaybookId,
        mutation: 'add',
      })
      await expect(
        store.mutateItem({
          workspaceId: workspaceA,
          createdBy: creatorA,
          collectionId: collection!.id,
          playbookId: workspaceBPlaybookId,
          mutation: 'add',
        }),
      ).resolves.toBe(false)
      await expect(
        store.mutateItem({
          workspaceId: workspaceA,
          createdBy: creatorB,
          collectionId: collection!.id,
          playbookId: workspaceAPlaybookId,
          mutation: 'add',
        }),
      ).resolves.toBe(false)
      await expect(
        store.mutateItem({
          workspaceId: workspaceB,
          createdBy: creatorA,
          collectionId: collection!.id,
          playbookId: builtInPlaybookId,
          mutation: 'add',
        }),
      ).resolves.toBe(false)

      const [updated] = await store.list({
        workspaceId: workspaceA,
        createdBy: creatorA,
      })
      expect(updated).toMatchObject({ itemCount: 2 })
      expect(updated?.playbookIds).toEqual(
        expect.arrayContaining([builtInPlaybookId, workspaceAPlaybookId]),
      )

      const sql = getSqlClient()
      const audits = await sql<{ action: string; count: number }[]>`
        select action, count(*)::int as count
        from audit_events
        where workspace_id = ${workspaceA} and resource_id = ${collection!.id}
        group by action
      `
      expect(audits).toEqual(
        expect.arrayContaining([
          { action: 'collection.created', count: 1 },
          { action: 'collection.item.added', count: 2 },
        ]),
      )
    })
  },
)
