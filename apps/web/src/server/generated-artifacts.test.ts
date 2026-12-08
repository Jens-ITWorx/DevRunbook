import type { GeneratedRun } from '@devrunbook/application'
import { describe, expect, it } from 'vitest'

import { renderAgentsSuggestion } from './generated-artifacts'

const run: GeneratedRun = {
  id: '00000000-0000-4000-8000-000000000003',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  generatedBy: '00000000-0000-4000-8000-000000000001',
  sourceDraftId: null,
  playbookVersionId: '00000000-0000-4000-8000-000000000004',
  snapshots: {
    playbook: {
      slug: 'safe-refactor',
      version: '1.0.0',
      digest: 'a'.repeat(64),
    },
    repositoryProfile: {
      contentDigest: 'b'.repeat(64),
      profile: {
        metadata: {
          name: 'safe-repository',
          revision: 3,
          contentDigest: 'b'.repeat(64),
        },
        spec: {
          paths: { protected: ['infra/production'] },
          commands: [
            {
              role: 'unit-test',
              command: 'pnpm test',
              workingDirectory: '.',
              confirmed: true,
              safeForAgentSuggestion: true,
              platform: 'any',
              shell: 'auto',
            },
            {
              role: 'migration-apply',
              command: 'do-not-export-secret-command',
              workingDirectory: '.',
              confirmed: false,
              safeForAgentSuggestion: false,
            },
          ],
          policies: { gitWrite: 'none', networkAccess: 'forbidden' },
        },
      },
    },
    normalizedInput: { request: 'private-task-input-must-not-appear' },
    policy: {},
    provenance: [],
  },
  lint: { exportReadiness: 'ready', findings: [] },
  renderedPrompt: '# Mission\n\nPrivate task body.\n',
  renderDigest: 'c'.repeat(64),
  idempotencyKey: 'generation-1',
  generatedAt: '2026-07-27T12:00:00.000Z',
}

describe('AGENTS.md recommendation projection', () => {
  it('uses only durable frozen profile controls and confirmed safe commands', () => {
    const output = renderAgentsSuggestion(run)
    expect(output).toContain('infra/production')
    expect(output).toContain('pnpm test')
    expect(output).toContain('Git writes: none')
    expect(output).not.toContain('private-task-input-must-not-appear')
    expect(output).not.toContain('Private task body')
    expect(output).not.toContain('do-not-export-secret-command')
  })

  it('requires a frozen repository profile', () => {
    expect(() =>
      renderAgentsSuggestion({
        ...run,
        snapshots: { ...run.snapshots, repositoryProfile: null },
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'agents_suggestion_profile_unavailable',
      }),
    )
  })
})
