import { classNames } from '../lib/class-names'
import { LifecycleBadge, RiskBadge, SourceBadge } from '../status/badges'
import type {
  PlaybookActions,
  PlaybookLabels,
  PlaybookPresentation,
} from './playbook-types'

export interface PlaybookDenseRowProps
  extends PlaybookPresentation, PlaybookActions {
  readonly className?: string
  readonly labels?: PlaybookLabels
}

export function PlaybookDenseRow({
  id,
  slug,
  title,
  outcome,
  category,
  type,
  riskTier,
  defaultAutonomy,
  lifecycle,
  source,
  version,
  updatedAt,
  favorite,
  matchReasons,
  detailHref,
  composeHref,
  favoriteBusy = false,
  onFavoriteChange,
  className,
  labels,
}: PlaybookDenseRowProps) {
  const copy = labels ?? defaultLabels
  const titleId = `playbook-${id}-dense-title`
  return (
    <article
      className={classNames('drb-playbook-dense-row', className)}
      aria-labelledby={titleId}
      data-playbook-slug={slug}
    >
      <div className="drb-playbook-dense-row__identity">
        <p className="drb-playbook-dense-row__eyebrow">
          {category} / {type}
        </p>
        <h2 id={titleId}>
          <a href={detailHref}>{title}</a>
        </h2>
        <p>{outcome}</p>
        {matchReasons && matchReasons.length > 0 ? (
          <p className="drb-playbook-dense-row__match">
            {copy.matches}: {matchReasons.join('; ')}
          </p>
        ) : null}
      </div>

      <div className="drb-playbook-dense-row__badges" aria-label={copy.status}>
        <LifecycleBadge value={lifecycle} />
        <SourceBadge value={source} />
        <RiskBadge value={riskTier} />
      </div>

      <dl className="drb-playbook-dense-row__facts">
        <div>
          <dt>{copy.autonomy}</dt>
          <dd>{defaultAutonomy}</dd>
        </div>
        <div>
          <dt>{copy.version}</dt>
          <dd>{version}</dd>
        </div>
        {updatedAt ? (
          <div>
            <dt>{copy.updated}</dt>
            <dd>
              <time dateTime={updatedAt}>{updatedAt}</time>
            </dd>
          </div>
        ) : null}
      </dl>

      <div className="drb-playbook-dense-row__actions">
        {onFavoriteChange ? (
          <button
            type="button"
            className="drb-playbook-dense-row__favorite"
            aria-label={
              favorite ? copy.removeFavorite(title) : copy.addFavorite(title)
            }
            aria-pressed={favorite}
            aria-busy={favoriteBusy || undefined}
            disabled={favoriteBusy}
            onClick={() => onFavoriteChange(!favorite)}
          >
            <span aria-hidden="true">{favorite ? copy.saved : copy.save}</span>
          </button>
        ) : null}
        <a
          className="drb-link-button drb-link-button--secondary"
          href={detailHref}
        >
          {copy.review}
        </a>
        {composeHref ? (
          <a
            className="drb-link-button drb-link-button--primary"
            href={composeHref}
          >
            {copy.compose}
          </a>
        ) : null}
      </div>
    </article>
  )
}

const defaultLabels: PlaybookLabels = {
  save: 'Save',
  saved: 'Saved',
  addFavorite: (title) => `Add ${title} to favorites`,
  removeFavorite: (title) => `Remove ${title} from favorites`,
  defaultAutonomy: 'Default autonomy',
  supportedRange: 'Supported range',
  rangeConnector: 'to',
  supportedTags: 'Supported tags',
  whyMatch: 'Why this matches',
  version: 'Version',
  autonomy: 'Autonomy',
  updated: 'Updated',
  status: 'Playbook status',
  matches: 'Matches',
  review: 'Review',
  compose: 'Compose',
}
