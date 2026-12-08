import {
  createCompositionDraft,
  getCompositionDraft,
  patchCompositionDraft,
  type ActorContext,
  type CompositionDraftResult,
  type PatchCompositionDraftResult,
} from '@devrunbook/application'
import {
  DrizzleCompositionDraftStore,
  DrizzlePlaybookCatalog,
  DrizzleWorkspaceAuthorizationLookup,
  getSqlClient,
} from '@devrunbook/db'

export interface CompositionPlaybookReference {
  readonly slug: string
  readonly version: string
}

export interface CompositionDraftWrite {
  readonly repositoryProfileRevisionId?: string | null
  readonly inputs?: unknown
  readonly scopeOverrides?: unknown
  readonly autonomyLevel?: string
  readonly workMode?: string
  readonly outputFormat?: string
  readonly lastRenderDigest?: string | null
}

export interface CompositionDraftHttpResult {
  readonly result: CompositionDraftResult | PatchCompositionDraftResult
  readonly playbook: CompositionPlaybookReference
}

function notFound(): never {
  throw Object.assign(new Error('Composition draft not found'), {
    code: 'composition_draft_not_found',
  })
}

export function createCompositionDraftServer() {
  const authorization = new DrizzleWorkspaceAuthorizationLookup()
  const store = new DrizzleCompositionDraftStore()
  const catalog = new DrizzlePlaybookCatalog()
  const dependencies = { authorization, store }

  async function resolvePlaybookByVersionId(
    actor: ActorContext,
    playbookVersionId: string,
  ): Promise<CompositionPlaybookReference> {
    const rows = await getSqlClient()<
      readonly { slug: string; version: string }[]
    >`
      select p.slug, pv.semantic_version as version
      from playbook_versions pv
      inner join playbooks p on p.id = pv.playbook_id
      where pv.id = ${playbookVersionId}
        and pv.published_at is not null
        and (p.source_type = 'built_in' or p.workspace_id = ${actor.workspaceId})
      limit 1
    `
    return rows[0] ?? notFound()
  }

  return {
    async create(
      actor: ActorContext,
      playbook: CompositionPlaybookReference,
      draft: Required<
        Pick<
          CompositionDraftWrite,
          'inputs' | 'autonomyLevel' | 'workMode' | 'outputFormat'
        >
      > &
        CompositionDraftWrite,
    ): Promise<CompositionDraftHttpResult> {
      const version = await catalog.findVersionBySlug(
        playbook.slug,
        playbook.version,
        undefined,
        { workspaceId: actor.workspaceId, userId: actor.userId },
      )
      if (!version) notFound()
      const result = await createCompositionDraft(dependencies, {
        actor: { userId: actor.userId },
        workspaceId: actor.workspaceId,
        playbookVersionId: version.id,
        repositoryProfileRevisionId: draft.repositoryProfileRevisionId ?? null,
        inputs: draft.inputs,
        scopeOverrides: draft.scopeOverrides ?? {},
        policyOverrides: {},
        autonomyLevel: draft.autonomyLevel,
        workMode: draft.workMode,
        outputFormat: draft.outputFormat,
        lastRenderDigest: null,
      })
      return { result, playbook }
    },

    async get(
      actor: ActorContext,
      draftId: string,
    ): Promise<CompositionDraftHttpResult> {
      const result = await getCompositionDraft(dependencies, {
        actor: { userId: actor.userId },
        workspaceId: actor.workspaceId,
        draftId,
      })
      return {
        result,
        playbook: await resolvePlaybookByVersionId(
          actor,
          result.draft.playbookVersionId,
        ),
      }
    },

    async patch(
      actor: ActorContext,
      draftId: string,
      expectedEtag: string,
      patch: CompositionDraftWrite,
    ): Promise<CompositionDraftHttpResult> {
      const result = await patchCompositionDraft(dependencies, {
        actor: { userId: actor.userId },
        workspaceId: actor.workspaceId,
        draftId,
        expectedEtag,
        patch,
      })
      return {
        result,
        playbook: await resolvePlaybookByVersionId(
          actor,
          result.draft.playbookVersionId,
        ),
      }
    },
  }
}

export type CompositionDraftServer = ReturnType<
  typeof createCompositionDraftServer
>

let productionServer: CompositionDraftServer | undefined

export function getCompositionDraftServer(): CompositionDraftServer {
  productionServer ??= createCompositionDraftServer()
  return productionServer
}
