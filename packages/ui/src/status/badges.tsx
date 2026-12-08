import type { HTMLAttributes } from 'react'

import { classNames } from '../lib/class-names'

export type RiskTier = 'low' | 'moderate' | 'high' | 'critical'
export type Lifecycle =
  'draft' | 'reviewed' | 'validated' | 'battle-tested' | 'deprecated'
export type PlaybookSource = 'built_in' | 'private' | 'imported'

const riskLabels: Readonly<Record<RiskTier, string>> = {
  low: 'Low risk',
  moderate: 'Moderate risk',
  high: 'High risk',
  critical: 'Critical risk',
}

const lifecycleLabels: Readonly<Record<Lifecycle, string>> = {
  draft: 'Draft',
  reviewed: 'Reviewed',
  validated: 'Validated',
  'battle-tested': 'Battle-tested',
  deprecated: 'Deprecated',
}

const sourceLabels: Readonly<Record<PlaybookSource, string>> = {
  built_in: 'Built-in',
  private: 'Private',
  imported: 'Imported',
}

export function getRiskLabel(value: RiskTier): string {
  return riskLabels[value]
}

export function getLifecycleLabel(value: Lifecycle): string {
  return lifecycleLabels[value]
}

export function getSourceLabel(value: PlaybookSource): string {
  return sourceLabels[value]
}

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  readonly value: string
  readonly label: string
  readonly kind: 'risk' | 'lifecycle' | 'source'
}

function Badge({ value, label, kind, className, ...props }: BadgeProps) {
  return (
    <span
      className={classNames(
        'drb-badge',
        `drb-badge--${kind}`,
        `drb-badge--${value.replaceAll('_', '-')}`,
        className,
      )}
      {...props}
    >
      {label}
    </span>
  )
}

export function RiskBadge({
  value,
  ...props
}: { readonly value: RiskTier } & Omit<BadgeProps, 'kind' | 'label'>) {
  return (
    <Badge {...props} kind="risk" value={value} label={riskLabels[value]} />
  )
}

export function LifecycleBadge({
  value,
  ...props
}: { readonly value: Lifecycle } & Omit<BadgeProps, 'kind' | 'label'>) {
  return (
    <Badge
      {...props}
      kind="lifecycle"
      value={value}
      label={lifecycleLabels[value]}
    />
  )
}

export function SourceBadge({
  value,
  ...props
}: { readonly value: PlaybookSource } & Omit<BadgeProps, 'kind' | 'label'>) {
  return (
    <Badge {...props} kind="source" value={value} label={sourceLabels[value]} />
  )
}
