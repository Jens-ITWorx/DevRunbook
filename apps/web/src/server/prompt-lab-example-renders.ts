import type { PrivatePlaybookDraft } from '@devrunbook/application'
import {
  composeCanonicalPrompt,
  renderDigest,
  type CanonicalPromptRequest,
  type PlaybookSpecification,
} from '@devrunbook/composer'
import { parse } from 'yaml'

import type { PromptLabExampleRender } from '../components/prompt-lab/prompt-lab-model'

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function reproducePromptLabExamples(
  draft: PrivatePlaybookDraft,
): readonly PromptLabExampleRender[] {
  const root = draft.packageJson as Record<string, unknown>
  if (!object(root.spec)) return []
  return draft.files
    .filter((file) => file.role === 'example')
    .map((file): PromptLabExampleRender => {
      try {
        const value = parse(
          new TextDecoder('utf-8', { fatal: true }).decode(file.content),
        ) as unknown
        if (
          !object(value) ||
          typeof value.workMode !== 'string' ||
          typeof value.autonomyLevel !== 'string' ||
          (value.inputs !== undefined && !object(value.inputs))
        ) {
          throw new TypeError('Example composition input is invalid')
        }
        const request: CanonicalPromptRequest = {
          metadata: {
            slug: draft.slug,
            version: draft.semanticVersion,
            title: draft.title,
          },
          specification: root.spec as unknown as PlaybookSpecification,
          template: draft.templateText,
          inputs: (value.inputs ?? {}) as CanonicalPromptRequest['inputs'],
          workMode: value.workMode,
          autonomyLevel:
            value.autonomyLevel as CanonicalPromptRequest['autonomyLevel'],
          repositoryProfile: null,
        }
        const renderedPrompt = composeCanonicalPrompt(request)
        const repeatedPrompt = composeCanonicalPrompt(request)
        return {
          path: file.path,
          status: 'reproduced',
          renderedPrompt,
          renderDigest: renderDigest(renderedPrompt),
          byteIdenticalRepeat: renderedPrompt === repeatedPrompt,
        }
      } catch {
        return {
          path: file.path,
          status: 'unavailable',
          message:
            'The stored example could not be reproduced by the production composer.',
        }
      }
    })
}
