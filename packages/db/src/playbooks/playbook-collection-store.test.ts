import { drizzle } from 'drizzle-orm/postgres-js'
import { describe, expect, it } from 'vitest'

import * as schema from '../schema'
import {
  buildAccessibleCollectionTargetQuery,
  buildOwnedCollectionsQuery,
  isOwnerNameConflict,
} from './playbook-collection-store'

const workspaceId = '00000000-0000-4000-8000-000000000001'
const createdBy = '00000000-0000-4000-8000-000000000002'
const collectionId = '00000000-0000-4000-8000-000000000003'
const playbookId = '00000000-0000-4000-8000-000000000004'

describe('collection authorization queries', () => {
  it('recognizes only the governed owner-name conflict through wrappers', () => {
    expect(
      isOwnerNameConflict({
        cause: {
          code: '23505',
          constraint_name: 'collections_owner_name_uq',
        },
      }),
    ).toBe(true)
    expect(
      isOwnerNameConflict({
        cause: { code: '23505', constraint_name: 'another_constraint' },
      }),
    ).toBe(false)
  })

  it('lists by both workspace and creator identity', () => {
    const database = drizzle.mock({ schema })
    const query = buildOwnedCollectionsQuery(database, {
      workspaceId,
      createdBy,
    }).toSQL()
    expect(query.sql).toContain('"collections"."workspace_id" = $')
    expect(query.sql).toContain('"collections"."created_by" = $')
    expect(query.params).toEqual(
      expect.arrayContaining([workspaceId, createdBy]),
    )
  })

  it('requires an owned collection and built-in or same-workspace playbook', () => {
    const database = drizzle.mock({ schema })
    const query = buildAccessibleCollectionTargetQuery(database, {
      workspaceId,
      createdBy,
      collectionId,
      playbookId,
    }).toSQL()
    expect(query.sql).toContain('inner join "playbooks"')
    expect(query.sql).toContain('"collections"."workspace_id" = $')
    expect(query.sql).toContain('"collections"."created_by" = $')
    expect(query.sql).toContain('"playbooks"."source_type" = $')
    expect(query.params).toEqual(
      expect.arrayContaining([
        workspaceId,
        createdBy,
        collectionId,
        playbookId,
        'built_in',
      ]),
    )
  })
})
