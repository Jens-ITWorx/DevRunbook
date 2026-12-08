import { notFound } from 'next/navigation'

import { PromptLabEditor } from '../../../components/prompt-lab/prompt-lab-editor'
import { buildPromptLabEditorModel } from '../../../components/prompt-lab/prompt-lab-model'
import { resolveAuthenticatedPageContext } from '../../../server/authenticated-page-context'
import { getPrivatePlaybookServer } from '../../../server/private-playbooks'
import { reproducePromptLabExamples } from '../../../server/prompt-lab-example-renders'

export const dynamic = 'force-dynamic'

export default async function PromptLabEditorPage({
  params,
}: {
  readonly params: Promise<{ readonly versionId: string }>
}) {
  const { versionId } = await params
  const actor = await resolveAuthenticatedPageContext(
    `/prompt-lab/${encodeURIComponent(versionId)}`,
  )
  try {
    const service = getPrivatePlaybookServer()
    const result = await service.get(actor, versionId)
    const qualityEvidence = await service.qualityEvidence(actor, versionId)
    const versions = await service.list(actor)
    const comparisonSummary = versions
      .filter(
        (candidate) =>
          candidate.playbookId === result.draft.playbookId &&
          candidate.versionId !== result.draft.versionId,
      )
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
    const comparison = comparisonSummary
      ? (await service.get(actor, comparisonSummary.versionId)).draft
      : undefined
    return (
      <PromptLabEditor
        model={buildPromptLabEditorModel(
          result.draft,
          result.etag,
          comparison,
          qualityEvidence,
          reproducePromptLabExamples(result.draft),
        )}
        canWrite={actor.workspaceRole !== 'viewer'}
      />
    )
  } catch (error) {
    const code =
      error !== null && typeof error === 'object' && 'code' in error
        ? String(error.code)
        : ''
    if (code === 'private_playbook_not_found') notFound()
    throw error
  }
}
