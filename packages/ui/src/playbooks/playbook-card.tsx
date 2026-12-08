import { classNames } from '../lib/class-names'
import { LifecycleBadge, RiskBadge, SourceBadge } from '../status/badges'
import type {
  PlaybookActions,
  PlaybookLabels,
  PlaybookPresentation,
} from './playbook-types'

export interface PlaybookCardProps
  extends PlaybookPresentation, PlaybookActions {
  readonly className?: string
  readonly labels?: PlaybookLabels
}

export function PlaybookCard({
  id,
  slug,
  title,
  outcome,
  category,
  type,
  riskTier,
  autonomyMinimum,
  autonomyMaximum,
  defaultAutonomy,
  tags,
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
}: PlaybookCardProps) {
  const copy = labels ?? defaultLabels
  const titleId = `playbook-${id}-title`
  return (
    <article
      className={classNames('drb-playbook-card', className)}
      aria-labelledby={titleId}
      data-playbook-slug={slug}
    >
      <header className="drb-playbook-card__header">
        <div className="drb-playbook-card__badges">
          <LifecycleBadge value={lifecycle} />
          <SourceBadge value={source} />
          <RiskBadge value={riskTier} />
        </div>
        {onFavoriteChange ? (
          <button
            type="button"
            className="drb-playbook-card__favorite"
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
      </header>

      <div className="drb-playbook-card__identity">
        <p className="drb-playbook-card__eyebrow">
          {category} / {type}
        </p>
        <h2 className="drb-playbook-card__title" id={titleId}>
          <a href={detailHref}>{title}</a>
        </h2>
        <p className="drb-playbook-card__outcome">{outcome}</p>
      </div>

      <dl className="drb-playbook-card__facts">
        <div>
          <dt>{copy.defaultAutonomy}</dt>
          <dd>{defaultAutonomy}</dd>
        </div>
        {autonomyMinimum && autonomyMaximum ? (
          <div>
            <dt>{copy.supportedRange}</dt>
            <dd>
              {autonomyMinimum} {copy.rangeConnector} {autonomyMaximum}
            </dd>
          </div>
        ) : null}
      </dl>

      {tags.length > 0 ? (
        <ul className="drb-playbook-card__tags" aria-label={copy.supportedTags}>
          {tags.slice(0, 4).map((tag) => (
            <li key={tag}>{tag}</li>
          ))}
        </ul>
      ) : null}

      {matchReasons && matchReasons.length > 0 ? (
        <div className="drb-playbook-card__match">
          <p>{copy.whyMatch}</p>
          <ul>
            {matchReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <footer className="drb-playbook-card__footer">
        <p className="drb-playbook-card__version">
          <span>
            {copy.version} {version}
          </span>
          {updatedAt ? <time dateTime={updatedAt}>{updatedAt}</time> : null}
        </p>
        <div className="drb-playbook-card__actions">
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
      </footer>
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
