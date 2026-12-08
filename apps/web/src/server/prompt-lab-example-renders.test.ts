import path from 'node:path'

import { describe, expect, it } from 'vitest'

import type {
  PlaybookPackageFileRole,
  PrivatePlaybookDraft,
} from '@devrunbook/application'
import { loadPlaybookPackage } from '@devrunbook/content'

import { reproducePromptLabExamples } from './prompt-lab-example-renders'

describe('Prompt Lab example reproduction', () => {
  it('renders a stored package example twice through the production composer', async () => {
    const record = await loadPlaybookPackage(
      path.resolve(process.cwd(), '../../content/playbooks/root-cause-bugfix'),
    )
    const draft: PrivatePlaybookDraft = {
      playbookId: 'playbook-1',
      versionId: 'version-1',
      logicalId: record.logicalId,
      slug: record.slug,
      semanticVersion: record.semanticVersion,
      title: record.title,
      summary: record.summary,
      category: record.category,
      riskTier: record.riskTier as PrivatePlaybookDraft['riskTier'],
      lifecycle: 'draft',
      draftRevision: 1,
      draftDigest: record.contentDigest,
      publishedAt: null,
      updatedAt: '2026-07-27T12:00:00.000Z',
      packageApiVersion: record.packageApiVersion,
      packageJson: record.packageJson,
      templateText: record.templateText,
      files: record.files.map((file) => ({
        ...file,
        role: file.role as PlaybookPackageFileRole,
        mediaType: file.path.endsWith('.yaml')
          ? 'application/yaml'
          : 'text/markdown',
        content:
          typeof file.content === 'string'
            ? new TextEncoder().encode(file.content)
            : file.content,
      })),
    }
    const [result] = reproducePromptLabExamples(draft)
    expect(result).toMatchObject({
      path: 'examples/minimal.yaml',
      status: 'reproduced',
      byteIdenticalRepeat: true,
    })
    if (result?.status !== 'reproduced') throw new Error('render unavailable')
    expect(result.renderDigest).toMatch(/^[a-f0-9]{64}$/u)
    expect(result.renderedPrompt).toContain('## Mission')
    expect(result.renderedPrompt).toContain('## Final reporting format')
  })
})
