import { createHash } from 'node:crypto'
import type { ActorContext, GeneratedRun } from '@devrunbook/application'
import { createRunPack } from '@devrunbook/artifacts'
import { describe, expect, it, vi } from 'vitest'

import { createRunPackImportServer } from './run-pack-imports'

const actor: ActorContext = {
  userId: '019fa0c7-e928-7720-b3f5-3c703b8a7ab6',
  workspaceId: '129fa0c7-e928-7720-b3f5-3c703b8a7ab6',
  workspaceRole: 'viewer',
  instanceRole: 'user',
}
const prompt = '# Mission\n\nVerify the immutable task.\n'
const renderDigest = createHash('sha256').update(prompt).digest('hex')
const run: GeneratedRun = {
  id: '229fa0c7-e928-4720-b3f5-3c703b8a7ab6',
  workspaceId: actor.workspaceId,
  generatedBy: actor.userId,
  sourceDraftId: null,
  playbookVersionId: '329fa0c7-e928-4720-b3f5-3c703b8a7ab6',
  snapshots: {
    playbook: {
      slug: 'safe-refactor',
      version: '1.2.0',
      digest: 'a'.repeat(64),
    },
    repositoryProfile: {
      contentDigest: 'b'.repeat(64),
    },
    normalizedInput: {},
    policy: {},
    provenance: [],
  },
  lint: { exportReadiness: 'ready', findings: [] },
  renderedPrompt: prompt,
  renderDigest,
  idempotencyKey: 'run-pack-import-test',
  generatedAt: '2026-07-27T09:30:00.000Z',
}

function archive(overrides: Partial<typeof run> = {}): Uint8Array {
  const source = { ...run, ...overrides }
  return createRunPack({
    slug: 'safe-refactor',
    run: {
      id: source.id,
      playbookId: 'safe-refactor',
      playbookVersion: '1.2.0',
      playbookDigest: 'a'.repeat(64),
      repositoryProfileDigest: 'b'.repeat(64),
      renderDigest: source.renderDigest,
      generatedAt: source.generatedAt,
      platformVersion: '0.1.0',
    },
    renderedPrompt: source.renderedPrompt,
  }).bytes
}

describe('Run Pack re-import server', () => {
  it('verifies archive integrity and binds it to the authorized historical run', async () => {
    const get = vi.fn(async () => run)
    const result = await createRunPackImportServer({ get }).verify(
      actor,
      archive(),
    )

    expect(get).toHaveBeenCalledWith(actor, run.id)
    expect(result).toMatchObject({
      runId: run.id,
      renderDigest,
      fileCount: 4,
    })
    expect(result.archiveSha256).toMatch(/^[a-f0-9]{64}$/u)
    expect(result.manifestDigest).toMatch(/^[a-f0-9]{64}$/u)
  })

  it('rejects a valid pack whose manifest does not match stored immutable identity', async () => {
    const changedRun = {
      ...run,
      snapshots: {
        ...run.snapshots,
        playbook: { ...run.snapshots.playbook, version: '1.3.0' },
      },
    }
    await expect(
      createRunPackImportServer({ get: async () => changedRun }).verify(
        actor,
        archive(),
      ),
    ).rejects.toMatchObject({ code: 'run_pack_historical_identity_mismatch' })
  })

  it('propagates the authorized historical lookup denial without degrading it', async () => {
    const denied = Object.assign(new Error('not found'), {
      code: 'generated_run_not_found',
    })
    await expect(
      createRunPackImportServer({
        get: async () => {
          throw denied
        },
      }).verify(actor, archive()),
    ).rejects.toBe(denied)
  })
})
