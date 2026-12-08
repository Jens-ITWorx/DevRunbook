import { describe, expect, it } from 'vitest'

import {
  composerSteps,
  draftEtag,
  errorMessages,
  hasUsableInputValue,
  idempotencyKey,
  initialInputs,
  inputControlId,
  playbookModel,
  simpleInputCopy,
  simpleInputMessage,
  simpleReviewValue,
  splitLines,
  splitSlugs,
} from './composer-model'

const manifest = {
  metadata: {
    title: 'Root-cause repair',
    summary: 'Find and repair the actual defect.',
    lifecycle: 'reviewed',
  },
  spec: {
    type: 'guided',
    modes: ['guided', 'execute'],
    defaultMode: 'execute',
    autonomy: { min: 'diagnose', max: 'repair', default: 'verify' },
    inputs: [
      {
        key: 'problemStatement',
        label: 'Problem statement',
        description: 'Describe observed and expected behavior.',
        type: 'multiline',
        required: true,
        sensitive: false,
      },
      {
        key: 'preserveCompatibility',
        label: 'Preserve compatibility',
        description: 'Keep existing public behavior.',
        type: 'boolean',
        required: true,
        sensitive: false,
        default: true,
      },
    ],
    validation: {
      commandRoles: ['unit-test', 'build'],
      checks: [
        {
          id: 'regression',
          description: 'Regression behavior is covered.',
          blocking: true,
          evidence: 'Test result.',
        },
      ],
    },
  },
}

describe('composer presentation model', () => {
  it('projects a validated package into the seven-step editor contract', () => {
    const model = playbookModel(
      'root-cause-bugfix',
      '1.0.0',
      'a'.repeat(64),
      manifest,
    )
    expect(composerSteps.map(([id]) => id)).toEqual([
      'playbook',
      'repository',
      'inputs',
      'scope',
      'autonomy',
      'validation',
      'review',
    ])
    expect(model).toMatchObject({
      defaultMode: 'execute',
      defaultAutonomy: 'verify',
      autonomyMin: 'diagnose',
      autonomyMax: 'repair',
      validationRoles: ['unit-test', 'build'],
    })
    expect(initialInputs(model)).toEqual({
      problemStatement: null,
      preserveCompatibility: true,
    })
  })

  it('normalizes path-list controls and links findings to governed fields', () => {
    expect(splitLines(' apps/web\r\npackages\napps/web\n')).toEqual([
      'apps/web',
      'packages',
    ])
    expect(splitSlugs(' Documentation \r\nAPI-change\nnot valid!\n')).toEqual([
      'documentation',
      'api-change',
    ])
    expect(inputControlId('inputs.problemStatement')).toBe(
      'composer-input-problemStatement',
    )
    expect(inputControlId('repositoryProfileRevisionId')).toBe(
      'composer-repository',
    )
    expect(inputControlId('scopeOverrides.includedPaths')).toBe(
      'composer-scope-included',
    )
    expect(inputControlId('unknown.path')).toBeNull()
  })

  it('builds stable concurrency and generation keys without exposing errors', () => {
    expect(draftEtag(4)).toBe('"draft:4"')
    const first = idempotencyKey('draft-id', 'b'.repeat(64))
    expect(first).toBe(idempotencyKey('draft-id', 'b'.repeat(64)))
    expect(first.length).toBeLessThanOrEqual(255)
    expect(
      errorMessages({
        error: {
          message: 'Invalid draft',
          details: [{ message: 'Required input is unresolved' }],
        },
      }),
    ).toEqual(['Required input is unresolved'])
    expect(errorMessages(new Error('secret-bearing detail'))).toEqual([])
  })

  it('keeps simple input copy human-readable without changing normalized values', () => {
    const targetFlows = {
      key: 'targetFlows',
      label: 'Target flows',
      description: 'Internal package description.',
      type: 'string-list',
      required: true,
      sensitive: false,
      options: [],
      defaultValue: null,
    } as const
    expect(simpleInputCopy(targetFlows).label).toBe(
      'Which parts should get the closest look?',
    )
    expect(
      simpleInputMessage('Input targetFlows does not match type string-list', [
        targetFlows,
      ]),
    ).toBe(
      'Input Which parts should get the closest look? needs at least one item',
    )
    expect(hasUsableInputValue(null)).toBe(false)
    expect(hasUsableInputValue([])).toBe(false)
    expect(hasUsableInputValue(['Primary journey'])).toBe(true)
    expect(simpleReviewValue(['Primary journey', 'Recovery'])).toBe(
      'Primary journey; Recovery',
    )
    expect(simpleReviewValue(true)).toBe('Yes')
    expect(simpleInputCopy(targetFlows, 'nl').label).toBe(
      'Welke onderdelen verdienen de meeste aandacht?',
    )
    expect(
      simpleInputMessage(
        'Input targetFlows does not match type string-list',
        [targetFlows],
        'nl',
      ),
    ).toBe(
      'Input Welke onderdelen verdienen de meeste aandacht? heeft minstens één item nodig',
    )
    expect(simpleReviewValue(true, 'nl')).toBe('Ja')
  })
})
