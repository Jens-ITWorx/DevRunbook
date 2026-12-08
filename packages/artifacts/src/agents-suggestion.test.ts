import { describe, expect, it } from 'vitest'

import {
  AgentsSuggestionError,
  createAgentsSuggestion,
} from './agents-suggestion'

const digest = 'a'.repeat(64)

function snapshot() {
  return {
    contentDigest: digest,
    profile: {
      metadata: {
        name: 'DevRunbook',
        revision: 4,
        contentDigest: digest,
      },
      spec: {
        commands: [
          {
            role: 'unit-test',
            command: 'pnpm test',
            workingDirectory: '.',
            platform: 'any',
            shell: 'auto',
            confirmed: true,
            safeForAgentSuggestion: true,
          },
          {
            role: 'build',
            command: 'unconfirmed --must-not-leak',
            workingDirectory: '.',
            confirmed: false,
            safeForAgentSuggestion: true,
          },
        ],
        paths: {
          protected: ['runtime/secrets'],
          excluded: ['node_modules'],
        },
        policies: {
          preserveBackwardCompatibility: true,
          newDependencies: 'justify',
          gitWrite: 'none',
          migrations: 'reversible-only',
          documentationRequired: true,
          networkAccess: 'forbidden',
          productionDataAccess: 'forbidden',
          environmentConstraints: ['Use Node.js 24'],
        },
      },
    },
  }
}

describe('createAgentsSuggestion', () => {
  it('renders only durable confirmed repository guidance as review-only text', () => {
    const result = createAgentsSuggestion({
      id: '4a36b398-5692-4da0-b915-78395579ca68',
      renderDigest: digest,
      repositoryProfileSnapshot: snapshot(),
    })
    const text = new TextDecoder().decode(result.content)

    expect(result.filename).toBe('AGENTS.md.suggested')
    expect(text).toContain('Review-only export')
    expect(text).toContain('pnpm test')
    expect(text).toContain('Protected: `runtime/secrets`')
    expect(text).toContain('Git writes: none')
    expect(text).toContain('Use Node.js 24')
    expect(text).not.toContain('unconfirmed --must-not-leak')
    expect(text).not.toContain('normalizedInput')
  })

  it('fails explicitly without an integrity-bound frozen profile', () => {
    expect(() =>
      createAgentsSuggestion({
        id: '4a36b398-5692-4da0-b915-78395579ca68',
        renderDigest: digest,
        repositoryProfileSnapshot: null,
      }),
    ).toThrowError(AgentsSuggestionError)
  })
})
