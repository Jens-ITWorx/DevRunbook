import type { StaticEvaluationCase } from '@devrunbook/application'
import { describe, expect, it } from 'vitest'

import { DrizzlePrivatePlaybookPublicationStore } from './private-playbook-publication-store'

describe('DrizzlePrivatePlaybookPublicationStore validation boundaries', () => {
  const store = new DrizzlePrivatePlaybookPublicationStore({} as never)

  it('rejects malformed explicit review evidence before persistence', async () => {
    await expect(
      store.attestReview({
        workspaceId: 'workspace',
        versionId: 'version',
        reviewedBy: 'reviewer',
        attestedDigest: 'not-a-digest',
        schemaAndSemanticValidationPassed: true,
        blockingLintFindingCount: -1,
        limitationsDocumented: true,
        unresolvedSafetyRegression: false,
        review: {},
        reviewedAt: new Date(),
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_review_invalid' })
  })

  it('rejects malformed target, fixture and environment digests without reading storage', async () => {
    const evaluationCase: StaticEvaluationCase = {
      id: 'case',
      version: '1.0.0',
      target: { id: 'private.case', version: '1.0.0', digest: 'x' },
      fixture: {
        id: 'fixture.case',
        version: '1.0.0',
        digest: 'y',
        environmentDigest: 'z',
      },
      expectedHeadings: [],
      requiredText: [],
      prohibitedText: [],
      deterministic: true,
    }
    await expect(
      store.upsertStaticCase({
        workspaceId: 'workspace',
        versionId: 'version',
        evaluationCase,
        caseDigest: 'bad',
        now: new Date(),
      }),
    ).rejects.toMatchObject({ code: 'private_playbook_evaluation_invalid' })
  })
})
