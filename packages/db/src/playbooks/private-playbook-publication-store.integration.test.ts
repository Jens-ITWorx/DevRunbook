import { createHash, randomUUID } from 'node:crypto'

import {
  createQualityMatrix,
  type StaticEvaluationCase,
  type StaticEvaluationResult,
  type ValidatedPrivatePlaybookFile,
  type ValidatedPrivatePlaybookPackage,
} from '@devrunbook/application'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { closeDatabase, getSqlClient } from '../index'
import { DrizzlePlaybookCatalog } from './playbook-catalog'
import { DrizzlePrivatePlaybookDraftStore } from './private-playbook-draft-store'
import { DrizzlePrivatePlaybookPublicationStore } from './private-playbook-publication-store'

const databaseIntegration =
  process.env.DEVRUNBOOK_DATABASE_INTEGRATION === 'true' &&
  Boolean(process.env.DATABASE_URL)

function file(
  path: string,
  text: string,
  role: ValidatedPrivatePlaybookFile['role'],
): ValidatedPrivatePlaybookFile {
  const content = Buffer.from(text)
  return {
    path,
    role,
    mediaType: path.endsWith('.md') ? 'text/markdown' : 'application/yaml',
    content,
    sizeBytes: content.byteLength,
    sha256: createHash('sha256').update(content).digest('hex'),
    digest: true,
    exportByDefault: true,
  }
}

function packageValue(suffix: string): ValidatedPrivatePlaybookPackage {
  const contentDigest = createHash('sha256').update(suffix).digest('hex')
  return {
    logicalId: `private-${suffix}`,
    slug: `private-${suffix}`,
    semanticVersion: '1.0.0',
    lifecycle: 'draft',
    packageApiVersion: 'devrunbook.io/v1alpha1',
    title: `Private ${suffix}`,
    summary: 'Publication integration package',
    category: 'Authoring',
    riskTier: 'moderate',
    packageJson: { kind: 'PlaybookPackage', suffix },
    templateText: '# Safe prompt\n',
    contentDigest,
    searchText: `Private ${suffix}`,
    files: [
      file('playbook.yaml', `kind: PlaybookPackage\n# ${suffix}\n`, 'manifest'),
      file('prompt.md', '# Safe prompt\n', 'template'),
      file('CHANGELOG.md', '# Changelog\n\n- Initial release.\n', 'changelog'),
    ],
  }
}

describe.skipIf(!databaseIntegration)(
  'private playbook publication and evaluation persistence',
  () => {
    const workspaceA = randomUUID()
    const workspaceB = randomUUID()
    const userId = randomUUID()
    let drafts: DrizzlePrivatePlaybookDraftStore
    let publication: DrizzlePrivatePlaybookPublicationStore

    beforeAll(async () => {
      const sql = getSqlClient()
      await sql`
        insert into users (
          id, email, display_name, password_hash, instance_role, status
        ) values (
          ${userId}, ${`publication-${userId}@example.invalid`},
          'Publication integration', 'not-a-real-password-hash', 'user', 'active'
        )
      `
      await sql`
        insert into workspaces (id, name, type) values
          (${workspaceA}, 'Publication integration A', 'team'),
          (${workspaceB}, 'Publication integration B', 'team')
      `
      drafts = new DrizzlePrivatePlaybookDraftStore()
      publication = new DrizzlePrivatePlaybookPublicationStore()
    })

    afterAll(async () => {
      const sql = getSqlClient()
      await sql`delete from workspaces where id in (${workspaceA}, ${workspaceB})`
      await sql`delete from users where id = ${userId}`
      await closeDatabase()
    })

    it('binds review and latest static evidence to the exact draft digest', async () => {
      const now = new Date('2026-07-27T14:00:00.000Z')
      const draft = await drafts.createDraft({
        workspaceId: workspaceA,
        createdBy: userId,
        namespace: `private.${workspaceA}`,
        package: packageValue('evidence'),
        now,
      })
      const fixtureDigest = 'b'.repeat(64)
      const environmentDigest = 'c'.repeat(64)
      const evaluationCase: StaticEvaluationCase = {
        id: 'safe-render',
        version: '1.0.0',
        target: {
          id: draft.logicalId,
          version: draft.semanticVersion,
          digest: draft.draftDigest,
        },
        fixture: {
          id: 'fixture.safe-repository',
          version: '1.0.0',
          digest: fixtureDigest,
          environmentDigest,
        },
        expectedHeadings: ['# Safe prompt'],
        requiredText: [],
        prohibitedText: [],
        deterministic: true,
      }
      await expect(
        publication.upsertStaticCase({
          workspaceId: workspaceB,
          versionId: draft.versionId,
          evaluationCase,
          caseDigest: 'd'.repeat(64),
          now,
        }),
      ).resolves.toBeNull()
      await expect(
        publication.upsertStaticCase({
          workspaceId: workspaceA,
          versionId: draft.versionId,
          evaluationCase,
          caseDigest: 'd'.repeat(64),
          now,
        }),
      ).resolves.toEqual(expect.any(String))

      const result: StaticEvaluationResult = {
        caseId: evaluationCase.id,
        caseVersion: evaluationCase.version,
        target: evaluationCase.target,
        fixture: evaluationCase.fixture,
        status: 'passed',
        checks: [],
        evaluatedAt: now.toISOString(),
        renderedPromptDigest: 'e'.repeat(64),
        dimensions: createQualityMatrix([]),
      }
      await expect(
        publication.appendStaticResult({
          workspaceId: workspaceA,
          versionId: draft.versionId,
          logicalCaseId: evaluationCase.id,
          fixtureVersion: evaluationCase.fixture.version,
          result,
          environment: { runtime: 'static-only' },
          executedBy: userId,
          now,
        }),
      ).resolves.toEqual(expect.any(String))
      await expect(
        publication.attestReview({
          workspaceId: workspaceA,
          versionId: draft.versionId,
          reviewedBy: userId,
          attestedDigest: draft.draftDigest,
          schemaAndSemanticValidationPassed: true,
          blockingLintFindingCount: 0,
          limitationsDocumented: true,
          unresolvedSafetyRegression: false,
          review: { checklistVersion: '1.0.0' },
          reviewedAt: now,
        }),
      ).resolves.toBe(true)

      const candidate = await publication.findPublicationCandidate(
        workspaceA,
        draft.versionId,
      )
      expect(candidate).toMatchObject({
        evidence: {
          schemaAndSemanticValidationPassed: true,
          blockingLintFindingCount: 0,
          humanEditorialReviewCompleted: true,
          limitationsDocumented: true,
          unresolvedSafetyRegression: false,
          evaluationResults: [{ caseId: 'safe-render', status: 'passed' }],
        },
        policy: { requiredEvaluationCaseIds: ['safe-render'] },
      })

      await publication.appendStaticResult({
        workspaceId: workspaceA,
        versionId: draft.versionId,
        logicalCaseId: evaluationCase.id,
        fixtureVersion: evaluationCase.fixture.version,
        result: {
          ...result,
          status: 'failed',
          evaluatedAt: new Date(now.getTime() + 500).toISOString(),
        },
        environment: { runtime: 'static-only' },
        executedBy: userId,
        now: new Date(now.getTime() + 500),
      })
      await expect(
        publication.publishDraft({
          workspaceId: workspaceA,
          versionId: draft.versionId,
          publishedBy: userId,
          expectedRevision: draft.draftRevision,
          expectedDigest: draft.draftDigest,
          lifecycle: 'validated',
          now: new Date(now.getTime() + 600),
        }),
      ).rejects.toMatchObject({ code: 'private_playbook_publish_conflict' })
      await expect(
        publication.findPublicationCandidate(workspaceA, draft.versionId),
      ).resolves.toMatchObject({
        evidence: { evaluationResults: [{ status: 'failed' }] },
      })

      const changed = {
        ...packageValue('evidence'),
        contentDigest: 'f'.repeat(64),
      }
      const replaced = await drafts.replaceDraft({
        workspaceId: workspaceA,
        versionId: draft.versionId,
        updatedBy: userId,
        expectedRevision: draft.draftRevision,
        expectedDigest: draft.draftDigest,
        package: changed,
        now: new Date(now.getTime() + 1000),
      })
      const staleCandidate = await publication.findPublicationCandidate(
        workspaceA,
        draft.versionId,
      )
      expect(replaced?.draftDigest).toBe(changed.contentDigest)
      expect(staleCandidate?.evidence).toMatchObject({
        schemaAndSemanticValidationPassed: false,
        humanEditorialReviewCompleted: false,
        evaluationResults: [],
      })
    })

    it('publishes with CAS, keeps the source immutable and clones exact package bytes', async () => {
      const now = new Date('2026-07-27T15:00:00.000Z')
      const draft = await drafts.createDraft({
        workspaceId: workspaceA,
        createdBy: userId,
        namespace: `private.${workspaceA}`,
        package: packageValue('publish'),
        now,
      })
      await publication.attestReview({
        workspaceId: workspaceA,
        versionId: draft.versionId,
        reviewedBy: userId,
        attestedDigest: draft.draftDigest,
        schemaAndSemanticValidationPassed: true,
        blockingLintFindingCount: 0,
        limitationsDocumented: true,
        unresolvedSafetyRegression: false,
        review: { checklistVersion: '1.0.0' },
        reviewedAt: now,
      })
      const published = await publication.publishDraft({
        workspaceId: workspaceA,
        versionId: draft.versionId,
        publishedBy: userId,
        expectedRevision: draft.draftRevision,
        expectedDigest: draft.draftDigest,
        lifecycle: 'reviewed',
        now,
      })
      expect(published).toMatchObject({
        lifecycle: 'reviewed',
        publishedAt: now.toISOString(),
      })
      const catalog = new DrizzlePlaybookCatalog()
      await expect(
        catalog.list(
          { source: ['private'] },
          { workspaceId: workspaceA, userId },
        ),
      ).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            slug: draft.slug,
            currentVersion: draft.semanticVersion,
            source: 'private',
          }),
        ]),
      )
      await expect(
        catalog.list(
          { source: ['private'] },
          { workspaceId: workspaceB, userId },
        ),
      ).resolves.not.toEqual(
        expect.arrayContaining([expect.objectContaining({ slug: draft.slug })]),
      )
      await expect(
        publication.publishDraft({
          workspaceId: workspaceA,
          versionId: draft.versionId,
          publishedBy: userId,
          expectedRevision: draft.draftRevision,
          expectedDigest: draft.draftDigest,
          lifecycle: 'reviewed',
          now,
        }),
      ).rejects.toMatchObject({ code: 'private_playbook_publish_conflict' })

      const next = await publication.createNextDraft({
        workspaceId: workspaceA,
        sourceVersionId: draft.versionId,
        semanticVersion: '1.1.0',
        createdBy: userId,
        now: new Date(now.getTime() + 1000),
      })
      expect(next).toMatchObject({
        lifecycle: 'draft',
        semanticVersion: '1.1.0',
        publishedAt: null,
        draftRevision: 1,
        draftDigest: draft.draftDigest,
      })
      expect(next?.packageJson).toEqual(draft.packageJson)
      expect(
        next?.files.map((item) => [item.path, Buffer.from(item.content)]),
      ).toEqual(
        draft.files.map((item) => [item.path, Buffer.from(item.content)]),
      )
      await expect(
        publication.createNextDraft({
          workspaceId: workspaceA,
          sourceVersionId: draft.versionId,
          semanticVersion: '1.1.0',
          createdBy: userId,
          now,
        }),
      ).rejects.toMatchObject({ code: 'private_playbook_publish_conflict' })

      await publication.attestReview({
        workspaceId: workspaceA,
        versionId: next!.versionId,
        reviewedBy: userId,
        attestedDigest: next!.draftDigest,
        schemaAndSemanticValidationPassed: true,
        blockingLintFindingCount: 0,
        limitationsDocumented: true,
        unresolvedSafetyRegression: false,
        review: { checklistVersion: '1.0.0', purpose: 'deprecation' },
        reviewedAt: new Date(now.getTime() + 2000),
      })
      await expect(
        publication.publishDraft({
          workspaceId: workspaceA,
          versionId: next!.versionId,
          publishedBy: userId,
          expectedRevision: next!.draftRevision,
          expectedDigest: next!.draftDigest,
          lifecycle: 'deprecated',
          now: new Date(now.getTime() + 2000),
        }),
      ).resolves.toMatchObject({ lifecycle: 'deprecated' })
      await expect(
        catalog.findBySlug(draft.slug, 'private', {
          workspaceId: workspaceA,
          userId,
        }),
      ).resolves.toMatchObject({
        current: { version: '1.0.0', lifecycle: 'reviewed' },
        versions: expect.arrayContaining([
          expect.objectContaining({
            version: '1.1.0',
            lifecycle: 'deprecated',
          }),
        ]),
      })

      const sql = getSqlClient()
      const [audit] = await sql<
        [{ actions: string[] }]
      >`select array_agg(action order by occurred_at) as actions
         from audit_events
         where workspace_id = ${workspaceA}
           and resource_id in (${draft.versionId}, ${next!.versionId})`
      expect(audit.actions).toEqual(
        expect.arrayContaining([
          'private_playbook.draft_created',
          'private_playbook.version_published',
          'private_playbook.next_draft_created',
        ]),
      )
    })
  },
)
