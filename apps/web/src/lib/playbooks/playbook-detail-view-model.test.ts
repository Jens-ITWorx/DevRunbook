import { describe, expect, it } from 'vitest'

import { createPlaybookDetailViewModel } from './playbook-detail-view-model'

function fullManifest() {
  return {
    metadata: {
      id: 'bugfix.root-cause',
      slug: 'root-cause-bugfix',
      version: '1.0.0',
      title: 'Root-Cause Bug Fix',
      summary: 'Find and repair the structural cause of a defect.',
      category: 'bugfixing',
      tags: ['bugfix', 'regression'],
      lifecycle: 'reviewed',
      riskTier: 'moderate',
      authors: [{ name: 'DevRunbook Core Team' }],
      license: 'MIT',
    },
    package: {
      files: [
        {
          path: 'prompt.md',
          role: 'template',
          digest: true,
          exportByDefault: false,
        },
        {
          path: 'README.md',
          role: 'documentation',
          digest: true,
          exportByDefault: false,
        },
      ],
    },
    spec: {
      type: 'guided',
      intent: {
        problem: 'A superficial patch can preserve the underlying defect.',
        outcome: 'Prove and repair the root cause with regression evidence.',
        whenToUse: ['A reproducible defect exists.'],
        whenNotToUse: ['The request is primarily a new feature.'],
      },
      modes: ['guided', 'execute', 'recovery'],
      defaultMode: 'execute',
      autonomy: { min: 'diagnose', default: 'verify', max: 'repair' },
      inputs: [
        {
          key: 'problemStatement',
          label: 'Problem statement',
          description: 'Describe the observed and expected behavior.',
          type: 'multiline',
          required: true,
          sensitive: false,
          includeInOutput: true,
        },
        {
          key: 'preserveCompatibility',
          label: 'Preserve compatibility',
          description: 'Keep existing public behavior compatible.',
          type: 'boolean',
          required: false,
          sensitive: false,
          includeInOutput: true,
          default: true,
          options: ['yes', 'no'],
        },
      ],
      compatibility: {
        repositoryRequired: true,
        languages: ['typescript'],
        frameworks: ['nextjs'],
        packageManagers: ['pnpm'],
        databases: ['postgresql'],
        deploymentTypes: ['docker'],
        requiredProfileCapabilities: ['test-command'],
        incompatibleConditions: [
          {
            fact: {
              path: 'repository.archived',
              operator: 'eq',
              value: true,
            },
          },
          {
            any: [
              {
                fact: {
                  path: 'platform.offline',
                  operator: 'truthy',
                },
              },
              {
                not: {
                  fact: {
                    path: 'repository.hasTests',
                    operator: 'truthy',
                  },
                },
              },
            ],
          },
        ],
      },
      workflow: [
        {
          id: 'reproduce',
          title: 'Reproduce the defect',
          instruction: 'Demonstrate the failing behavior before changing it.',
          required: true,
          when: {
            fact: { path: 'inputs.canReproduce', operator: 'truthy' },
          },
        },
      ],
      guardrails: [
        {
          id: 'no-test-weakening',
          severity: 'blocking',
          text: 'Do not weaken tests to obtain a passing result.',
          rationale: 'Passing evidence must remain meaningful.',
        },
      ],
      validation: {
        commandRoles: ['lint', 'unit-test'],
        checks: [
          {
            id: 'regression',
            type: 'artifact',
            description: 'Regression evidence covers the root cause.',
            blocking: true,
            evidence: 'Focused test and passing result.',
          },
        ],
      },
      completion: {
        criteria: ['The root cause is repaired.', 'Relevant checks pass.'],
      },
    },
    quality: {
      reviewStatus: 'technical-reviewed',
      testedStacks: ['typescript'],
      knownLimitations: ['Production-only failures may require a fixture.'],
      evaluationCaseIds: ['root-cause-bugfix.static-structure'],
    },
  }
}

describe('playbook detail view model', () => {
  it('projects every Milestone 2 detail panel from safe package data', () => {
    const detail = createPlaybookDetailViewModel({
      version: '1.0.0',
      digest: 'a'.repeat(64),
      lifecycle: 'reviewed',
      publishedAt: new Date('2026-01-02T03:04:05.000Z'),
      manifest: fullManifest(),
    })

    expect(detail.identity).toEqual({
      id: 'bugfix.root-cause',
      slug: 'root-cause-bugfix',
      version: '1.0.0',
      title: 'Root-Cause Bug Fix',
      summary: 'Find and repair the structural cause of a defect.',
      category: 'bugfixing',
      tags: ['bugfix', 'regression'],
      lifecycle: 'reviewed',
      riskTier: 'moderate',
      type: 'guided',
      digest: 'a'.repeat(64),
      publishedAt: '2026-01-02T03:04:05.000Z',
      authors: ['DevRunbook Core Team'],
      license: 'MIT',
    })
    expect(detail.intent).toMatchObject({
      problem: expect.stringContaining('superficial patch'),
      outcome: expect.stringContaining('root cause'),
      whenToUse: ['A reproducible defect exists.'],
      whenNotToUse: ['The request is primarily a new feature.'],
    })
    expect(detail.inputs).toEqual([
      expect.objectContaining({
        key: 'problemStatement',
        required: true,
        defaultValue: null,
      }),
      expect.objectContaining({
        key: 'preserveCompatibility',
        required: false,
        defaultValue: 'true',
        options: ['yes', 'no'],
      }),
    ])
    expect(detail.modes).toEqual({
      supported: ['guided', 'execute', 'recovery'],
      default: 'execute',
    })
    expect(detail.autonomy).toEqual({
      min: 'diagnose',
      default: 'verify',
      max: 'repair',
    })
    expect(detail.compatibility).toMatchObject({
      repositoryRequired: true,
      languages: ['typescript'],
      frameworks: ['nextjs'],
      packageManagers: ['pnpm'],
      databases: ['postgresql'],
      deploymentTypes: ['docker'],
      requiredProfileCapabilities: ['test-command'],
      incompatibleConditions: [
        'repository.archived eq true',
        'any (platform.offline truthy; not (repository.hasTests truthy))',
      ],
    })
    expect(detail.workflow).toEqual([
      expect.objectContaining({
        id: 'reproduce',
        required: true,
        condition: 'inputs.canReproduce truthy',
      }),
    ])
    expect(detail.guardrails).toEqual([
      expect.objectContaining({
        id: 'no-test-weakening',
        severity: 'blocking',
        rationale: 'Passing evidence must remain meaningful.',
      }),
    ])
    expect(detail.validation).toEqual({
      commandRoles: ['lint', 'unit-test'],
      checks: [
        expect.objectContaining({
          id: 'regression',
          blocking: true,
          evidence: 'Focused test and passing result.',
        }),
      ],
    })
    expect(detail.completion.criteria).toEqual([
      'The root cause is repaired.',
      'Relevant checks pass.',
    ])
    expect(detail.quality).toEqual({
      reviewStatus: 'technical-reviewed',
      testedStacks: ['typescript'],
      knownLimitations: ['Production-only failures may require a fixture.'],
      evaluationCaseIds: ['root-cause-bugfix.static-structure'],
    })
    expect(detail.packageFiles).toEqual([
      {
        path: 'prompt.md',
        role: 'template',
        includedInDigest: true,
        exportByDefault: false,
      },
      expect.objectContaining({ path: 'README.md', role: 'documentation' }),
    ])
    expect(detail.replacement).toBeNull()
    expect(detail.recommendation).toEqual({
      state: 'recommended',
      isRecommended: true,
    })
  })

  it.each([
    ['draft', 'draft', false],
    ['reviewed', 'recommended', true],
    ['validated', 'recommended', true],
    ['battle-tested', 'recommended', true],
    ['deprecated', 'deprecated', false],
    ['unknown', 'unavailable', false],
  ] as const)(
    'maps %s lifecycle to an explicit %s recommendation state',
    (lifecycle, state, isRecommended) => {
      expect(
        createPlaybookDetailViewModel({
          lifecycle,
          manifest: fullManifest(),
        }).recommendation,
      ).toEqual({ state, isRecommended })
    },
  )

  it('projects a deprecated replacement slug', () => {
    const manifest = fullManifest()
    manifest.metadata.lifecycle = 'deprecated'
    Object.assign(manifest.metadata, { replacement: 'newer-playbook' })

    const detail = createPlaybookDetailViewModel({
      lifecycle: 'deprecated',
      manifest,
    })

    expect(detail.replacement).toBe('newer-playbook')
    expect(detail.recommendation.isRecommended).toBe(false)
  })

  it('fails closed for malformed fields and returns text rather than executable HTML', () => {
    const detail = createPlaybookDetailViewModel({
      version: 42,
      lifecycle: ['reviewed'],
      publishedAt: { invalid: true },
      manifest: {
        metadata: {
          title: '<img src=x onerror=alert(1)>',
          tags: ['safe', 42],
          authors: [{ name: 'Author' }, { name: 7 }, '<script>'],
        },
        package: { files: [{ path: 3, digest: 'yes' }, 'not-a-file'] },
        spec: {
          intent: { outcome: '<script>alert(1)</script>' },
          inputs: [{ key: 'valid', required: 'true', default: ['a', 'b'] }],
          compatibility: {
            repositoryRequired: 'true',
            incompatibleConditions: [{ arbitrary: '<b>unsafe</b>' }],
          },
          workflow: ['not-a-step'],
        },
        quality: 'invalid',
      },
    })

    expect(detail.identity.title).toBe('<img src=x onerror=alert(1)>')
    expect(detail.intent.outcome).toBe('<script>alert(1)</script>')
    expect(detail.identity.tags).toEqual(['safe'])
    expect(detail.identity.authors).toEqual(['Author'])
    expect(detail.identity.version).toBe('')
    expect(detail.identity.publishedAt).toBeNull()
    expect(detail.inputs).toEqual([
      expect.objectContaining({
        key: 'valid',
        required: false,
        defaultValue: '["a","b"]',
      }),
    ])
    expect(detail.compatibility.repositoryRequired).toBe(false)
    expect(detail.compatibility.incompatibleConditions).toEqual([])
    expect(detail.workflow).toEqual([])
    expect(detail.packageFiles).toEqual([
      expect.objectContaining({ path: '', includedInDigest: false }),
    ])
    expect(detail.recommendation).toEqual({
      state: 'unavailable',
      isRecommended: false,
    })
    expect('html' in detail).toBe(false)
  })
})
