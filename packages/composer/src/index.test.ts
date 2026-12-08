import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

import {
  autonomyLines,
  composeCanonicalPrompt,
  interpolateTemplate,
  normalizeText,
  renderDigest,
  renderValue,
  type CanonicalPromptRequest,
  type PlaybookMetadata,
  type PlaybookSpecification,
  type RepositoryProfile,
} from './index.js'

const repositoryRoot = path.resolve(import.meta.dirname, '../../..')

describe('normalizeText', () => {
  it('normalizes line endings and trims surrounding whitespace', () => {
    expect(normalizeText(' \r\n alpha\rbravo \r\n')).toBe('alpha\nbravo')
  })
})

describe('renderValue', () => {
  it.each([
    [null, 'None'],
    ['', 'None'],
    [false, 'false'],
    [true, 'true'],
    [[], 'None'],
    [['TypeScript', 'Rust'], 'TypeScript, Rust'],
    [{ z: 1, a: { d: 2, c: 1 } }, '{"a":{"c":1,"d":2},"z":1}'],
  ])('renders %j as %s', (value, expected) => {
    expect(renderValue(value)).toBe(expected)
  })
})

describe('interpolateTemplate', () => {
  it('interpolates inputs and repository names and removes a leading H1', () => {
    expect(
      interpolateTemplate(
        '# Template heading\r\n\r\nFor {{ repository.displayName }}: {{ inputs.items }}.',
        { items: ['one', 'two'] },
        'Example repository',
      ),
    ).toBe('For Example repository: one, two.')
  })

  it('rejects unresolved variables and residual delimiters', () => {
    expect(() =>
      interpolateTemplate('{{ inputs.missing }}', {}, 'repo'),
    ).toThrow('Unresolved template variable: inputs.missing')
    expect(() =>
      interpolateTemplate('{{ inputs.value }', { value: 'x' }, 'repo'),
    ).toThrow('Rendered template still contains a template delimiter')
  })
})

describe('autonomyLines', () => {
  it.each([
    'observe',
    'diagnose',
    'plan',
    'implement',
    'verify',
    'repair',
  ] as const)('renders reference-v1 behavior for %s', (level) => {
    const lines = autonomyLines(level, 'guided')
    expect(lines).toHaveLength(4)
    expect(lines[1]).toBe(`Selected autonomy level: **${level}**.`)
  })
})

describe('canonical condition boundary', () => {
  it('does not evaluate conditions that the upstream safety resolver owns', () => {
    const request: CanonicalPromptRequest = {
      metadata: {
        slug: 'condition-boundary',
        version: '1.0.0',
        title: 'Condition boundary',
      },
      specification: {
        intent: { outcome: 'Preserve the canonical renderer boundary.' },
        guardrails: [
          {
            text: 'Already resolved guardrail.',
            when: {
              fact: { path: 'inputs.enabled', operator: 'eq', value: false },
            },
          },
        ],
        workflow: [
          {
            title: 'Already resolved step',
            instruction: 'Render in declaration order.',
            required: false,
            when: {
              fact: { path: 'inputs.enabled', operator: 'eq', value: false },
            },
          },
        ],
      },
      template: '# Context\n\nNo inputs.',
      inputs: {},
      workMode: 'guided',
      autonomyLevel: 'plan',
    }

    const rendered = composeCanonicalPrompt(request)
    expect(rendered).toContain('- Already resolved guardrail.')
    expect(rendered).toContain('1. **Already resolved step** (conditional)')
  })
})

describe('all golden prompts', () => {
  it('renders all 28 production prompts byte-for-byte', async () => {
    const contentRoot = path.join(repositoryRoot, 'content/playbooks')
    const profile = parse(
      await readFile(
        path.join(
          repositoryRoot,
          'examples/repository-profiles/example-profile.yaml',
        ),
        'utf8',
      ),
    ) as RepositoryProfile
    const directories = (await readdir(contentRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
    expect(directories).toHaveLength(28)

    for (const directory of directories) {
      const playbookRoot = path.join(contentRoot, directory)
      const playbook = parse(
        await readFile(path.join(playbookRoot, 'playbook.yaml'), 'utf8'),
      ) as {
        metadata: PlaybookMetadata
        spec: PlaybookSpecification & {
          compatibility?: { repositoryRequired?: boolean }
          template: { main: string }
        }
      }
      const example = parse(
        await readFile(
          path.join(playbookRoot, 'examples/minimal.yaml'),
          'utf8',
        ),
      ) as {
        workMode: string
        autonomyLevel: CanonicalPromptRequest['autonomyLevel']
        inputs?: CanonicalPromptRequest['inputs']
        repositoryProfile?: string
      }
      const selectedProfile =
        example.repositoryProfile ||
        playbook.spec.compatibility?.repositoryRequired
          ? profile
          : null
      const rendered = composeCanonicalPrompt({
        metadata: playbook.metadata,
        specification: playbook.spec,
        template: await readFile(
          path.join(playbookRoot, playbook.spec.template.main),
          'utf8',
        ),
        inputs: example.inputs ?? {},
        workMode: example.workMode,
        autonomyLevel: example.autonomyLevel,
        repositoryProfile: selectedProfile,
      })
      const golden = await readFile(
        path.join(
          repositoryRoot,
          'examples/rendered-prompts',
          `${playbook.metadata.slug}.md`,
        ),
        'utf8',
      )
      expect(rendered, playbook.metadata.slug).toBe(golden)
      expect(renderDigest(rendered), `${playbook.metadata.slug} digest`).toBe(
        renderDigest(golden),
      )
    }
  })
})
