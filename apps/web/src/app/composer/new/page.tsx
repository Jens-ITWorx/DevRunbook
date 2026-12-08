import { ArrowLeft, BookOpenCheck, GitBranch, ShieldCheck } from 'lucide-react'
import Link from 'next/link'

import { ComposerDraftLauncher } from '../../../components/composer/composer-draft-launcher'
import { playbookModel } from '../../../components/composer/composer-model'
import styles from '../../../components/composer/composer-workspace.module.css'
import {
  getPlaybookDetail,
  getPlaybookVersion,
} from '../../../lib/built-in-playbooks'
import { resolveAuthenticatedPageContext } from '../../../server/authenticated-page-context'
import { getRepositoryProfileServer } from '../../../server/repository-profiles'

export const dynamic = 'force-dynamic'

export default async function ComposerSelectionPage({
  searchParams,
}: {
  readonly searchParams: Promise<{
    playbook?: string
    version?: string
    repository?: string
  }>
}) {
  const { playbook, version, repository } = await searchParams
  const actor = await resolveAuthenticatedPageContext('/composer/new')
  const scope = { workspaceId: actor.workspaceId, userId: actor.userId }
  const [detail, selected] = playbook
    ? await Promise.all([
        getPlaybookDetail(playbook, scope),
        version ? getPlaybookVersion(playbook, version, scope) : null,
      ])
    : [null, null]
  const repositoryContext = repository
    ? await getRepositoryProfileServer()
        .getProfile(actor, repository)
        .catch(() => null)
    : null

  if (!detail || !selected) {
    return (
      <div className={styles.selectionPage}>
        <header className={styles.selectionHero}>
          <div>
            <p className={styles.eyebrow}>Guided composer</p>
            <h1>Choose an immutable playbook</h1>
            <p>
              Start from a reviewed package version. Repository context remains
              optional unless the selected playbook requires it.
            </p>
          </div>
        </header>
        <section className={styles.launcher}>
          <BookOpenCheck aria-hidden="true" />
          <h2>No exact playbook version is selected.</h2>
          <p>
            The Library exposes lifecycle, risk, supported autonomy and exact
            package digest before you begin.
          </p>
          <Link
            className="drb-link-button drb-link-button--primary"
            href="/library"
          >
            Browse the Library
          </Link>
        </section>
        {repositoryContext ? (
          <section className={styles.selectionCard}>
            <ShieldCheck aria-hidden="true" />
            <h2>Repository context retained</h2>
            <p>{repositoryContext.revision.profile.metadata.name}</p>
            <p>
              Protected paths:{' '}
              {repositoryContext.revision.profile.spec.paths.protected.join(
                ', ',
              ) || 'none declared'}
            </p>
          </section>
        ) : null}
      </div>
    )
  }

  const model = playbookModel(
    detail.slug,
    selected.version,
    selected.digest,
    selected.manifest,
  )

  return (
    <div className={styles.selectionPage}>
      <Link className="drb-back-link" href={`/library/${detail.slug}`}>
        <ArrowLeft aria-hidden="true" size={16} /> Review playbook
      </Link>
      <header className={styles.selectionHero}>
        <div>
          <p className={styles.eyebrow}>Guided composer</p>
          <h1>{model.title}</h1>
          <p>{model.summary}</p>
        </div>
        <span className={styles.runBadge}>{model.lifecycle}</span>
      </header>
      <div className={styles.selectionGrid}>
        <section className={styles.selectionCard}>
          <BookOpenCheck aria-hidden="true" />
          <h2>Immutable playbook source</h2>
          <p>
            {model.slug}@{model.version} · {model.type}
          </p>
          <code>sha256:{model.digest}</code>
        </section>
        <section className={styles.selectionCard}>
          {repositoryContext ? (
            <>
              <ShieldCheck aria-hidden="true" />
              <h2>{repositoryContext.revision.profile.metadata.name}</h2>
              <p>
                Profile revision {repositoryContext.revision.revisionNumber} is
                retained by immutable revision ID.
              </p>
              <code>sha256:{repositoryContext.revision.contentDigest}</code>
            </>
          ) : (
            <>
              <GitBranch aria-hidden="true" />
              <h2>Profile-free start</h2>
              <p>
                Choose a repository in the draft or explicitly continue without
                one. No commands or paths will be invented.
              </p>
            </>
          )}
        </section>
      </div>
      <ComposerDraftLauncher
        canWrite={actor.workspaceRole !== 'viewer'}
        playbook={model}
        repositoryProfileRevisionId={repositoryContext?.revision.id ?? null}
      />
    </div>
  )
}
