import { drizzle } from 'drizzle-orm/postgres-js'
import { describe, expect, it } from 'vitest'

import * as schema from '../schema'
import {
  buildAuthorizedWorkspaceSelectionQuery,
  buildDeterministicActiveWorkspaceQuery,
  buildWorkspaceAuthorizationQuery,
} from './workspace-authorization'

describe('workspace authorization query', () => {
  it('binds actor and target IDs while joining active, non-deleted ownership records', () => {
    const database = drizzle.mock({ schema })
    const userId = '00000000-0000-4000-8000-000000000001'
    const workspaceId = '00000000-0000-4000-8000-000000000002'
    const query = buildWorkspaceAuthorizationQuery(
      database,
      userId,
      workspaceId,
    ).toSQL()

    expect(query.sql).toContain('from "users"')
    expect(query.sql).toContain('inner join "workspace_memberships"')
    expect(query.sql).toContain('inner join "workspaces"')
    expect(query.sql).toContain('"users"."deleted_at" is null')
    expect(query.sql).toContain('"workspaces"."deleted_at" is null')
    expect(query.sql).toContain('"users"."status" = $')
    expect(query.params).toEqual(
      expect.arrayContaining([userId, workspaceId, 'active']),
    )
  })

  it('selects one active membership in stable workspace order', () => {
    const database = drizzle.mock({ schema })
    const userId = '00000000-0000-4000-8000-000000000001'
    const query = buildDeterministicActiveWorkspaceQuery(
      database,
      userId,
    ).toSQL()

    expect(query.sql).toContain('inner join "workspace_memberships"')
    expect(query.sql).toContain('"users"."status" = $')
    expect(query.sql).toContain('"users"."deleted_at" is null')
    expect(query.sql).toContain('"workspaces"."deleted_at" is null')
    expect(query.sql).toContain(
      'order by "workspaces"."created_at" asc, "workspaces"."id" asc',
    )
    expect(query.params).toEqual(expect.arrayContaining([userId, 'active']))
  })

  it('lists only active non-deleted memberships in stable display order', () => {
    const database = drizzle.mock({ schema })
    const userId = '00000000-0000-4000-8000-000000000001'
    const query = buildAuthorizedWorkspaceSelectionQuery(
      database,
      userId,
    ).toSQL()

    expect(query.sql).toContain('inner join "workspace_memberships"')
    expect(query.sql).toContain('"users"."status" = $')
    expect(query.sql).toContain('"users"."deleted_at" is null')
    expect(query.sql).toContain('"workspaces"."deleted_at" is null')
    expect(query.sql).toContain(
      'order by "workspaces"."name" asc, "workspaces"."id" asc',
    )
    expect(query.params).toEqual(expect.arrayContaining([userId, 'active']))
  })
})
