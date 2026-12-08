import {
  generateAuthoritativeComposition,
  generateCompositionFromDraft,
  getGeneratedRun,
  listGeneratedRuns,
  previewAuthoritativeComposition,
  type ActorContext,
  type AuthoritativeCompositionResult,
  type GeneratedRun,
  type GeneratedRunHistoryQuery,
  type GeneratedRunPage,
  type StoreGeneratedRunResult,
} from '@devrunbook/application'
import {
  DrizzleCompositionSourceReader,
  DrizzleCompositionDraftStore,
  DrizzleGeneratedRunStore,
  DrizzleGeneratedArtifactStore,
  DrizzleWorkspaceAuthorizationLookup,
} from '@devrunbook/db'

export interface AuthoritativeCompositionHttpRequest {
  readonly playbook: { readonly slug: string; readonly version: string }
  readonly repositoryProfileRevisionId?: string | null
  readonly inputs: Readonly<Record<string, unknown>>
  readonly scopeOverrides?: Readonly<Record<string, unknown>>
  readonly workMode: string
  readonly autonomyLevel: string
  readonly outputFormat: string
}

function notFound(): never {
  throw Object.assign(new Error('Generated task not found'), {
    code: 'generated_run_not_found',
  })
}

export function createAuthoritativeCompositionServer(
  now: () => Date = () => new Date(),
  nextId: () => string = () => crypto.randomUUID(),
) {
  const authorization = new DrizzleWorkspaceAuthorizationLookup()
  const sources = new DrizzleCompositionSourceReader()
  const drafts = new DrizzleCompositionDraftStore()
  const store = new DrizzleGeneratedRunStore()
  const artifacts = new DrizzleGeneratedArtifactStore()
  const compositionDependencies = { authorization, sources }
  const generationDependencies = {
    ...compositionDependencies,
    store,
    now,
    nextId,
  }

  const authoritativeRequest = (
    actor: ActorContext,
    request: AuthoritativeCompositionHttpRequest,
  ) => ({
    actor: { userId: actor.userId },
    workspaceId: actor.workspaceId,
    playbook: request.playbook,
    repositoryProfileRevisionId: request.repositoryProfileRevisionId ?? null,
    inputs: request.inputs,
    ...(request.scopeOverrides
      ? { scopeOverrides: request.scopeOverrides }
      : {}),
    workMode: request.workMode,
    autonomyLevel: request.autonomyLevel as
      'observe' | 'diagnose' | 'plan' | 'implement' | 'verify' | 'repair',
    outputFormat: request.outputFormat as 'prompt' | 'markdown' | 'run-pack',
  })

  return {
    preview(
      actor: ActorContext,
      request: AuthoritativeCompositionHttpRequest,
    ): Promise<AuthoritativeCompositionResult> {
      return previewAuthoritativeComposition(
        compositionDependencies,
        authoritativeRequest(actor, request),
      )
    },

    generate(
      actor: ActorContext,
      request: AuthoritativeCompositionHttpRequest,
      idempotencyKey: string,
      sourceDraftId?: string,
    ): Promise<StoreGeneratedRunResult> {
      if (sourceDraftId) {
        return generateCompositionFromDraft(
          { ...generationDependencies, drafts },
          {
            actor: { userId: actor.userId },
            workspaceId: actor.workspaceId,
            draftId: sourceDraftId,
            idempotencyKey,
          },
        )
      }
      return generateAuthoritativeComposition(generationDependencies, {
        ...authoritativeRequest(actor, request),
        idempotencyKey,
      })
    },

    async get(actor: ActorContext, runId: string): Promise<GeneratedRun> {
      return (
        (await getGeneratedRun(
          { reader: store, workspaceAuthorization: authorization },
          {
            actor: { userId: actor.userId },
            workspaceId: actor.workspaceId,
            runId,
          },
        )) ?? notFound()
      )
    },

    listArtifacts(actor: ActorContext, runId: string) {
      return artifacts.listByRunInWorkspace(runId, actor.workspaceId)
    },

    list(
      actor: ActorContext,
      query: GeneratedRunHistoryQuery,
    ): Promise<GeneratedRunPage> {
      return listGeneratedRuns(
        { reader: store, workspaceAuthorization: authorization },
        {
          actor: { userId: actor.userId },
          workspaceId: actor.workspaceId,
          query,
        },
      )
    },
  }
}

export type AuthoritativeCompositionServer = ReturnType<
  typeof createAuthoritativeCompositionServer
>

let productionServer: AuthoritativeCompositionServer | undefined

export function getAuthoritativeCompositionServer(): AuthoritativeCompositionServer {
  productionServer ??= createAuthoritativeCompositionServer()
  return productionServer
}
