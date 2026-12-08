import type { RepositoryProfile } from '@devrunbook/repository-intel'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import {
  RepositorySnapshotStore,
  digestRepositoryEvidence,
} from '../repositories/repository-snapshot-store'
import { RepositoryRefreshScheduler } from '../repositories/repository-refresh-scheduler'
import { DrizzleGiteaIntegrationStore } from './gitea-integration-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

function envelope(seed: number, lastFour: string) {
  return {
    envelopeVersion: 1 as const,
    keyVersion: `v${seed}`,
    nonce: Buffer.alloc(12, seed),
    ciphertext: Buffer.alloc(48, seed + 1),
    authTag: Buffer.alloc(16, seed + 2),
    lastFour,
  }
}

function probe(status: 'healthy' | 'degraded' | 'failed' = 'healthy') {
  return {
    normalizedBaseUrl: 'https://gitea.example.test/',
    status,
    serverVersion: '1.24.0',
    remoteIdentity: { id: '7', login: 'devrunbook' },
    capabilities: {
      'repository-list': 'supported' as const,
      contents: 'supported' as const,
    },
    healthCode: status === 'healthy' ? null : ('REMOTE_UNAVAILABLE' as const),
    warnings: [],
  }
}

function profile(name: string): RepositoryProfile {
  return {
    apiVersion: 'devrunbook.io/v1alpha1',
    kind: 'RepositoryProfile',
    metadata: {
      name,
      revision: 1,
      source: 'gitea',
      sourceReference: 'gitea:example/acme/service',
    },
    spec: {
      repositoryType: 'single-app',
      defaultBranch: 'main',
      stack: {
        languages: ['TypeScript'],
        frameworks: [],
        packageManagers: ['pnpm'],
        databases: [],
        deploymentTypes: ['Docker'],
        testFrameworks: ['Vitest'],
      },
      commands: [],
      paths: {
        applicationRoots: ['src'],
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
        networkAccess: 'read-only-approved-hosts',
        productionDataAccess: 'forbidden',
      },
      sourceFacts: [
        {
          path: '/spec/defaultBranch',
          value: 'main',
          source: 'gitea',
          evidence: ['repository.default_branch'],
          confidence: 'high',
        },
      ],
    },
  }
}

describe.skipIf(!databaseIntegration)('Gitea persistence integration', () => {
  const workspaceA = randomUUID()
  const workspaceB = randomUUID()
  const userId = randomUUID()
  const jobId = randomUUID()
  let integrations: DrizzleGiteaIntegrationStore
  let snapshots: RepositorySnapshotStore

  beforeAll(async () => {
    const sql = getSqlClient()
    await sql`
        insert into users (
          id, email, display_name, password_hash, instance_role, status
        ) values (
          ${userId}, ${`gitea-${userId}@example.invalid`}, 'Gitea persistence',
          'not-a-real-password-hash', 'user', 'active'
        )
      `
    await sql`
        insert into workspaces (id, name, type) values
          (${workspaceA}, 'Gitea persistence A', 'team'),
          (${workspaceB}, 'Gitea persistence B', 'team')
      `
    await sql`
        insert into workspace_memberships (workspace_id, user_id, role)
        values (${workspaceA}, ${userId}, 'editor')
      `
    await sql`
        insert into jobs (
          id, workspace_id, type, state, idempotency_key, payload_json
        ) values (
          ${jobId}, ${workspaceA}, 'gitea.repository-snapshot', 'running',
          ${`snapshot-${jobId}`}, '{}'::jsonb
        )
      `
    integrations = new DrizzleGiteaIntegrationStore()
    snapshots = new RepositorySnapshotStore()
  })

  afterAll(async () => {
    const sql = getSqlClient()
    await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
    await sql`delete from users where id = ${userId}`
    await closeDatabase()
  })

  it('stores an encrypted envelope but returns only a safe workspace projection', async () => {
    const created = await integrations.createWithSecret({
      id: randomUUID(),
      workspaceId: workspaceA,
      createdBy: userId,
      displayName: 'Internal Gitea',
      baseUrl: 'https://gitea.example.test/',
      allowPrivateHttp: false,
      requestTimeoutMs: 15_000,
      secret: envelope(1, '1234'),
      probe: probe(),
    })

    expect(created).toMatchObject({
      workspaceId: workspaceA,
      secretLastFour: '1234',
      serverVersion: '1.24.0',
      remoteIdentity: { id: '7', login: 'devrunbook' },
    })
    expect(JSON.stringify(created)).not.toMatch(/ciphertext|authTag|nonce/u)
    await expect(
      integrations.findSafeForWorkspace(workspaceB, created.id),
    ).resolves.toBeNull()
    await expect(
      integrations.findWithSecretForWorkspace(workspaceB, created.id),
    ).resolves.toBeNull()
    const credential = await integrations.findWithSecretForWorkspace(
      workspaceA,
      created.id,
    )
    expect(credential?.secret.ciphertext).toEqual(Buffer.alloc(48, 2))

    await expect(
      integrations.rotateSecret({
        workspaceId: workspaceB,
        integrationId: created.id,
        actorId: userId,
        secret: envelope(2, '5678'),
        probe: probe(),
      }),
    ).resolves.toBeNull()
    const rotated = await integrations.rotateSecret({
      workspaceId: workspaceA,
      integrationId: created.id,
      actorId: userId,
      secret: envelope(2, '5678'),
      probe: probe(),
    })
    expect(rotated).toMatchObject({
      status: 'healthy',
      secretLastFour: '5678',
    })

    await expect(
      integrations.updateHealth({
        workspaceId: workspaceA,
        integrationId: created.id,
        actorId: userId,
        probe: probe(),
      }),
    ).resolves.toMatchObject({ status: 'healthy' })
    await expect(
      integrations.updateHealth({
        workspaceId: workspaceA,
        integrationId: created.id,
        actorId: userId,
        probe: {
          ...probe('degraded'),
          capabilities: { authorization: 'Bearer leaked-value' },
        } as never,
      }),
    ).rejects.toThrow('Gitea capability snapshot is invalid')

    const imported = await integrations.importExternalRepository({
      workspaceId: workspaceA,
      integrationId: created.id,
      repository: {
        externalId: '42',
        owner: 'acme',
        name: 'service',
        defaultBranch: 'main',
        archived: false,
        private: true,
        permissions: { pull: true, push: false, admin: false },
      },
    })
    expect(imported).toMatchObject({ created: true, externalId: '42' })
    await expect(
      integrations.importExternalRepository({
        workspaceId: workspaceA,
        integrationId: created.id,
        repository: {
          externalId: '42',
          owner: 'acme',
          name: 'service',
          defaultBranch: 'trunk',
          archived: false,
          private: true,
          permissions: { pull: true, push: false, admin: false },
        },
      }),
    ).resolves.toMatchObject({
      id: imported!.id,
      created: false,
      defaultBranch: 'trunk',
    })
    await expect(
      integrations.importExternalRepository({
        workspaceId: workspaceB,
        integrationId: created.id,
        repository: {
          externalId: '42',
          owner: 'acme',
          name: 'service',
          defaultBranch: 'main',
          archived: false,
          private: true,
          permissions: { pull: true, push: false, admin: false },
        },
      }),
    ).resolves.toBeNull()
    await expect(
      integrations.findImportedRepositoryForWorkspace(workspaceA, imported!.id),
    ).resolves.toMatchObject({
      id: imported!.id,
      integrationId: created.id,
      externalId: '42',
      defaultBranch: 'trunk',
    })
    await expect(
      integrations.findImportedRepositoryForWorkspace(workspaceB, imported!.id),
    ).resolves.toBeNull()

    const collecting = await snapshots.beginCollection({
      workspaceId: workspaceA,
      repositoryId: imported!.id,
      integrationId: created.id,
      syncJobId: jobId,
    })
    expect(collecting).toMatchObject({ state: 'collecting', syncJobId: jobId })
    await expect(
      integrations.listImportedRepositoriesForIntegration(
        workspaceA,
        created.id,
      ),
    ).resolves.toEqual([
      expect.objectContaining({
        id: imported!.id,
        latestSnapshotState: 'collecting',
        hasCompletedSnapshot: false,
      }),
    ])
    await expect(
      snapshots.resolveCollectionTarget({
        workspaceId: workspaceA,
        integrationId: created.id,
        repositoryId: imported!.id,
        syncJobId: jobId,
      }),
    ).resolves.toEqual({
      snapshotId: collecting!.id,
      owner: 'acme',
      name: 'service',
    })
    await expect(
      snapshots.beginCollection({
        workspaceId: workspaceB,
        repositoryId: imported!.id,
        integrationId: created.id,
        syncJobId: jobId,
      }),
    ).rejects.toThrow('different input')

    const evidence = {
      repository: { id: '42', defaultBranch: 'main' },
      files: [{ path: 'package.json', digest: 'a'.repeat(64) }],
    }
    const completed = await snapshots.completeCollection({
      workspaceId: workspaceA,
      repositoryId: imported!.id,
      snapshotId: collecting!.id,
      createdBy: userId,
      capabilities: { contents: 'supported', governance: 'forbidden' },
      evidence,
      profile: profile('Acme service'),
      profileRevisionPolicy: 'create-initial-only',
      findings: [
        {
          ruleId: 'governance-visibility-limited',
          severity: 'info',
          title: 'Governance visibility is limited',
          rationale: 'The token cannot read branch protection settings.',
          evidencePointer: '/capabilities/governance',
          recommendedPlaybookSlug: 'gitea-best-practices',
        },
      ],
    })
    expect(completed).toMatchObject({
      snapshot: {
        state: 'complete',
        evidenceDigest: digestRepositoryEvidence(evidence),
      },
      profileRevision: { revisionNumber: 1 },
      findingCount: 1,
    })
    await expect(
      snapshots.getLastComplete(workspaceB, imported!.id),
    ).resolves.toBeNull()
    await expect(
      snapshots.getLastComplete(workspaceA, imported!.id),
    ).resolves.toMatchObject({ id: collecting!.id, state: 'complete' })
    await expect(
      integrations.listImportedRepositoriesForIntegration(
        workspaceA,
        created.id,
      ),
    ).resolves.toEqual([
      expect.objectContaining({
        id: imported!.id,
        latestSnapshotState: 'complete',
        hasCompletedSnapshot: true,
      }),
    ])

    const sql = getSqlClient()
    await expect(
      sql`update repository_snapshots set evidence_json = '{}'::jsonb where id = ${collecting!.id}`,
    ).rejects.toBeDefined()
    const [secretAuditLeak] = await sql<{ body: string }[]>`
        select string_agg(metadata_json::text, '') as body from audit_events
        where resource_id = ${created.id}
      `
    expect(secretAuditLeak?.body ?? '').not.toMatch(
      /ciphertext|authTag|nonce|Bearer|leaked-value/u,
    )

    const refreshJobId = randomUUID()
    await sql`
        insert into jobs (
          id, workspace_id, type, state, idempotency_key, payload_json
        ) values (
          ${refreshJobId}, ${workspaceA}, 'gitea.repository-snapshot', 'running',
          ${`snapshot-${refreshJobId}`}, '{}'::jsonb
        )
      `
    const refresh = await snapshots.beginCollection({
      workspaceId: workspaceA,
      repositoryId: imported!.id,
      integrationId: created.id,
      syncJobId: refreshJobId,
    })
    const proposedProfile = profile('Unreviewed remote name')
    await expect(
      snapshots.completeCollection({
        workspaceId: workspaceA,
        repositoryId: imported!.id,
        snapshotId: refresh!.id,
        createdBy: userId,
        capabilities: { contents: 'supported' },
        evidence: {
          repository: { id: '42', defaultBranch: 'trunk' },
          proposedProfile: JSON.parse(JSON.stringify(proposedProfile)) as never,
        },
        profile: proposedProfile,
        profileRevisionPolicy: 'create-initial-only',
        findings: [],
      }),
    ).resolves.toMatchObject({
      snapshot: { state: 'complete' },
      profileRevision: null,
    })
    const [profileState] = await sql<
      { revision_count: number; display_name: string }[]
    >`
        select count(pr.id)::int as revision_count, max(r.display_name) as display_name
        from repositories r
        left join repository_profile_revisions pr on pr.repository_id = r.id
        where r.id = ${imported!.id}
        group by r.id
      `
    expect(profileState).toEqual({
      revision_count: 1,
      display_name: 'Acme service',
    })

    const failedJobId = randomUUID()
    await sql`
        insert into jobs (
          id, workspace_id, type, state, idempotency_key, payload_json
        ) values (
          ${failedJobId}, ${workspaceA}, 'gitea.repository-snapshot', 'running',
          ${`snapshot-${failedJobId}`}, '{}'::jsonb
        )
      `
    const failed = await snapshots.beginCollection({
      workspaceId: workspaceA,
      repositoryId: imported!.id,
      integrationId: created.id,
      syncJobId: failedJobId,
    })
    await expect(
      snapshots.failCollection({
        workspaceId: workspaceA,
        snapshotId: failed!.id,
        safeCode: 'REMOTE_UNAVAILABLE',
      }),
    ).resolves.toBe(true)
    await expect(
      snapshots.getLastComplete(workspaceA, imported!.id),
    ).resolves.toMatchObject({ id: refresh!.id, state: 'complete' })

    const scheduledAt = new Date(Date.now() + 2 * 3_600_000)
    await expect(
      new RepositoryRefreshScheduler(sql).plan({
        staleAfterHours: 1,
        now: scheduledAt,
      }),
    ).resolves.toMatchObject({ queued: 1 })
    await expect(
      new RepositoryRefreshScheduler(sql).plan({
        staleAfterHours: 1,
        now: scheduledAt,
      }),
    ).resolves.toMatchObject({ queued: 0 })
    const [planned] = await sql<{ jobs: number; snapshots: number }[]>`
      select
        count(distinct j.id)::int as jobs,
        count(distinct s.id)::int as snapshots
      from jobs j
      join repository_snapshots s on s.sync_job_id = j.id
      where j.workspace_id = ${workspaceA}
        and j.type = 'gitea.repository-snapshot'
        and j.state = 'queued'
        and j.payload_json->>'repositoryId' = ${imported!.id}
    `
    expect(planned).toEqual({ jobs: 1, snapshots: 1 })

    await expect(
      integrations.deleteForWorkspace({
        workspaceId: workspaceB,
        integrationId: created.id,
        actorId: userId,
      }),
    ).resolves.toBe(false)
    await expect(
      integrations.deleteForWorkspace({
        workspaceId: workspaceA,
        integrationId: created.id,
        actorId: userId,
      }),
    ).resolves.toBe(true)
    await expect(
      snapshots.getLastComplete(workspaceA, imported!.id),
    ).resolves.toMatchObject({
      id: refresh!.id,
      state: 'complete',
      integrationId: null,
    })
  })
})
