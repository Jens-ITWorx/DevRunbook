import { notFound } from 'next/navigation'
import { DrizzleCompositionSourceReader } from '@devrunbook/db'

import {
  playbookModel,
  type ComposerRepositoryOption,
  type ComposerValue,
  type CompositionRequestModel,
  type DraftEnvelope,
} from '../../../components/composer/composer-model'
import { ComposerWorkspace } from '../../../components/composer/composer-workspace'
import { getPlaybookVersion } from '../../../lib/built-in-playbooks'
import { resolveAuthenticatedPageContext } from '../../../server/authenticated-page-context'
import { getCompositionDraftServer } from '../../../server/composition-drafts'
import { getRepositoryProfileServer } from '../../../server/repository-profiles'
import { cookies, headers } from 'next/headers'
import { detectLocale } from '../../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

function errorCode(error: unknown): string | null {
  return error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : null
}

export default async function ComposerDraftPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ draftId: string }>
  readonly searchParams: Promise<{ simple?: string }>
}) {
  const { draftId } = await params
  const cookieStore = await cookies()
  const locale = detectLocale(
    cookieStore.get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const simpleMode = (await searchParams).simple === '1'
  const actor = await resolveAuthenticatedPageContext(
    `/composer/${encodeURIComponent(draftId)}`,
  )
  let loaded
  try {
    loaded = await getCompositionDraftServer().get(actor, draftId)
  } catch (error) {
    if (
      ['composition_draft_not_found', 'workspace_access_denied'].includes(
        errorCode(error) ?? '',
      )
    )
      notFound()
    throw error
  }
  const version = await getPlaybookVersion(
    loaded.playbook.slug,
    loaded.playbook.version,
    { workspaceId: actor.workspaceId, userId: actor.userId },
  )
  if (!version) notFound()

  const repositoryServer = getRepositoryProfileServer()
  const repositoryPage = await repositoryServer
    .list(actor, { archived: false, limit: 100 })
    .catch(() => ({ items: [], nextCursor: null }))
  const repositoryResults = await Promise.all(
    repositoryPage.items.map(async (repository) => {
      const current = await repositoryServer
        .getProfile(actor, repository.id)
        .catch(() => null)
      if (!current) return null
      return {
        repositoryId: repository.id,
        revisionId: current.revision.id,
        name: repository.displayName,
        revision: current.revision.revisionNumber,
        digest: current.revision.contentDigest,
        protectedPaths: current.revision.profile.spec.paths.protected,
        excludedPaths: current.revision.profile.spec.paths.excluded,
        isCurrent: true,
      } satisfies ComposerRepositoryOption
    }),
  )
  const currentRepositories = repositoryResults.filter(
    (item) => item !== null,
  ) satisfies readonly ComposerRepositoryOption[]
  const draft = loaded.result.draft
  const selectedRevision = draft.repositoryProfileRevisionId
    ? await new DrizzleCompositionSourceReader()
        .findRepositoryProfileRevision(
          actor.workspaceId,
          draft.repositoryProfileRevisionId,
        )
        .catch(() => null)
    : null
  const selectedIsCurrent = currentRepositories.some(
    (item) => item.revisionId === selectedRevision?.id,
  )
  const repositories =
    selectedRevision && !selectedIsCurrent
      ? [
          {
            repositoryId: selectedRevision.repositoryId,
            revisionId: selectedRevision.id,
            name: selectedRevision.profile.metadata.name,
            revision: selectedRevision.revisionNumber,
            digest: selectedRevision.contentDigest,
            protectedPaths: selectedRevision.profile.spec.paths.protected,
            excludedPaths: selectedRevision.profile.spec.paths.excluded,
            isCurrent: false,
          } satisfies ComposerRepositoryOption,
          ...currentRepositories,
        ]
      : currentRepositories
  const scope = draft.scopeOverrides as Readonly<Record<string, unknown>>
  const request: CompositionRequestModel = {
    playbook: loaded.playbook,
    repositoryProfileRevisionId: draft.repositoryProfileRevisionId,
    workMode: draft.workMode,
    autonomyLevel: draft.autonomyLevel,
    inputs: draft.inputs as Readonly<Record<string, ComposerValue>>,
    scopeOverrides: {
      includedPaths: Array.isArray(scope.includedPaths)
        ? scope.includedPaths.filter(
            (item): item is string => typeof item === 'string',
          )
        : [],
      excludedPaths: Array.isArray(scope.excludedPaths)
        ? scope.excludedPaths.filter(
            (item): item is string => typeof item === 'string',
          )
        : [],
      allowableChangeTypes: Array.isArray(scope.allowableChangeTypes)
        ? scope.allowableChangeTypes.filter(
            (item): item is string => typeof item === 'string',
          )
        : [],
      repositoryWideRead: scope.repositoryWideRead !== false,
    },
    outputFormat: 'prompt',
  }
  const envelope: DraftEnvelope = {
    id: draft.id,
    revision: draft.revision,
    request,
    lastRenderDigest: draft.lastRenderDigest,
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
  }

  return (
    <ComposerWorkspace
      canWrite={actor.workspaceRole !== 'viewer'}
      initialDraft={envelope}
      initialEtag={loaded.result.etag}
      playbook={playbookModel(
        loaded.playbook.slug,
        version.version,
        version.digest,
        version.manifest,
      )}
      repositories={repositories}
      locale={locale}
      simpleMode={simpleMode}
    />
  )
}
