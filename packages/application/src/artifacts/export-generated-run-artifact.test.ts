import type { GeneratedRun, WorkspaceAuthorizationLookup } from '..'
import { describe, expect, it, vi } from 'vitest'

import type {
  GeneratedArtifactMetadata,
  GeneratedArtifactMetadataStore,
  ImmutableArtifactStorage,
} from './generated-artifact'
import { exportGeneratedRunArtifact } from './export-generated-run-artifact'

const userId = '00000000-0000-4000-8000-000000000001'
const workspaceId = '00000000-0000-4000-8000-000000000002'
const runId = '00000000-0000-4000-8000-000000000003'
const run: GeneratedRun = {
  id: runId,
  workspaceId,
  generatedBy: userId,
  sourceDraftId: null,
  playbookVersionId: '00000000-0000-4000-8000-000000000004',
  snapshots: {
    playbook: { slug: 'root-cause-bugfix' },
    repositoryProfile: null,
    normalizedInput: {},
    policy: {},
    provenance: [],
  },
  lint: { exportReadiness: 'ready', findings: [] },
  renderedPrompt: '# Mission\n\nRepair it.\n',
  renderDigest: 'a'.repeat(64),
  idempotencyKey: 'run-generation',
  generatedAt: '2026-07-27T12:00:00.000Z',
}

class MemoryMetadata implements GeneratedArtifactMetadataStore {
  artifact: GeneratedArtifactMetadata | null = null

  async createIdempotently(candidate: GeneratedArtifactMetadata) {
    if (!this.artifact) {
      this.artifact = candidate
      return { artifact: candidate, created: true }
    }
    return { artifact: this.artifact, created: false }
  }

  async findByIdInWorkspace(id: string, requestedWorkspaceId: string) {
    return this.artifact?.id === id &&
      this.artifact.workspaceId === requestedWorkspaceId
      ? this.artifact
      : null
  }

  async listByRunInWorkspace(
    requestedRunId: string,
    requestedWorkspaceId: string,
  ) {
    return this.artifact?.runId === requestedRunId &&
      this.artifact.workspaceId === requestedWorkspaceId
      ? [this.artifact]
      : []
  }
}

class MemoryStorage implements ImmutableArtifactStorage {
  readonly bytes = new Map<string, Uint8Array>()

  async putImmutable(key: string, content: Uint8Array) {
    const created = !this.bytes.has(key)
    this.bytes.set(key, new Uint8Array(content))
    return { created }
  }

  async read(key: string) {
    const content = this.bytes.get(key)
    if (!content) throw new Error('missing')
    return new Uint8Array(content)
  }
}

function authorization(
  role: 'viewer' | 'editor',
): WorkspaceAuthorizationLookup {
  return {
    findWorkspaceAuthorization: vi.fn(async () => ({
      userId,
      workspaceId,
      instanceRole: 'user' as const,
      workspaceRole: role,
      userStatus: 'active' as const,
    })),
  }
}

function dependencies(role: 'viewer' | 'editor' = 'editor') {
  return {
    authorization: authorization(role),
    metadata: new MemoryMetadata(),
    storage: new MemoryStorage(),
    runs: { findByIdForWorkspace: vi.fn(async () => run) },
    now: () => new Date('2026-07-28T12:00:00.000Z'),
    maxArtifactBytes: 1_000_000,
    retentionDays: 90,
    markdownRenderer: {
      render: vi.fn(async (historicalRun: GeneratedRun) => ({
        content: new TextEncoder().encode(
          `<!-- task -->\n\n${historicalRun.renderedPrompt}`,
        ),
        filename: 'DevRunbook-root-cause-bugfix-TASK.md',
        mediaType: 'text/markdown; charset=utf-8',
      })),
    },
  }
}

describe('authoritative generated-run artifact export', () => {
  it.each([
    ['prompt_text', 'text/plain; charset=utf-8', '.txt'],
    ['markdown', 'text/markdown; charset=utf-8', '.md'],
  ] as const)(
    'renders %s directly from immutable prompt bytes',
    async (type, mediaType, extension) => {
      const deps = dependencies()
      const first = await exportGeneratedRunArtifact(deps, {
        actor: { userId },
        workspaceId,
        runId,
        artifactType: type,
        idempotencyKey: `export-${type}`,
      })
      const second = await exportGeneratedRunArtifact(deps, {
        actor: { userId },
        workspaceId,
        runId,
        artifactType: type,
        idempotencyKey: `export-${type}`,
      })

      expect(first.created).toBe(true)
      expect(second.created).toBe(false)
      expect(first.artifact.id).toBe(second.artifact.id)
      expect(first.artifact.mediaType).toBe(mediaType)
      expect(first.artifact.filename).toMatch(new RegExp(`\\${extension}$`))
      expect(first.artifact.expiresAt).toBe('2026-10-26T12:00:00.000Z')
      const expectedContent =
        type === 'markdown'
          ? `<!-- task -->\n\n${run.renderedPrompt}`
          : run.renderedPrompt
      expect(
        new TextDecoder().decode(
          await deps.storage.read(first.artifact.storageKey),
        ),
      ).toBe(expectedContent)
    },
  )

  it('denies viewer creation before loading or rendering the run', async () => {
    const deps = dependencies('viewer')
    await expect(
      exportGeneratedRunArtifact(deps, {
        actor: { userId },
        workspaceId,
        runId,
        artifactType: 'markdown',
        idempotencyKey: 'viewer-export',
      }),
    ).rejects.toMatchObject({ code: 'workspace_access_denied' })
    expect(deps.runs.findByIdForWorkspace).not.toHaveBeenCalled()
  })

  it('exposes an explicit run-pack degraded state and enforces size bounds', async () => {
    const unavailable = dependencies()
    await expect(
      exportGeneratedRunArtifact(unavailable, {
        actor: { userId },
        workspaceId,
        runId,
        artifactType: 'run_pack_zip',
        idempotencyKey: 'zip-export',
      }),
    ).rejects.toMatchObject({ code: 'generated_artifact_renderer_unavailable' })

    const bounded = { ...dependencies(), maxArtifactBytes: 2 }
    await expect(
      exportGeneratedRunArtifact(bounded, {
        actor: { userId },
        workspaceId,
        runId,
        artifactType: 'markdown',
        idempotencyKey: 'bounded-export',
      }),
    ).rejects.toMatchObject({ code: 'generated_artifact_too_large' })
  })
})
