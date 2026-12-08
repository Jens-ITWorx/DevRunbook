import type { ReactNode } from 'react'

import { classNames } from '../lib/class-names'
import { Surface } from '../primitives/surface'

export type StatePanelTone = 'neutral' | 'info' | 'warning' | 'danger'

export interface StatePanelProps {
  readonly title: string
  readonly description: ReactNode
  readonly tone?: StatePanelTone
  readonly icon?: ReactNode
  readonly actions?: ReactNode
  readonly className?: string
  readonly live?: boolean
}

export function StatePanel({
  title,
  description,
  tone = 'neutral',
  icon,
  actions,
  className,
  live = false,
}: StatePanelProps) {
  return (
    <Surface
      as="section"
      className={classNames(
        'drb-state-panel',
        `drb-state-panel--${tone}`,
        className,
      )}
      role={tone === 'danger' ? 'alert' : live ? 'status' : undefined}
      aria-live={live && tone !== 'danger' ? 'polite' : undefined}
    >
      {icon ? (
        <div className="drb-state-panel__icon" aria-hidden="true">
          {icon}
        </div>
      ) : null}
      <div className="drb-state-panel__body">
        <h2 className="drb-state-panel__title">{title}</h2>
        <div className="drb-state-panel__description">{description}</div>
        {actions ? (
          <div className="drb-state-panel__actions">{actions}</div>
        ) : null}
      </div>
    </Surface>
  )
}
