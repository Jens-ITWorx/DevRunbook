'use client'

import type { SupportedLocale } from '../presentation/presentation-model'
import type { WorkspaceOption } from './shell-types'

export interface WorkspaceSwitcherProps {
  readonly workspaces: readonly WorkspaceOption[]
  readonly activeWorkspaceId: string
  readonly onWorkspaceChange?: (workspaceId: string) => void
  readonly disabled?: boolean
  readonly locale?: SupportedLocale
}

export function WorkspaceSwitcher({
  workspaces,
  activeWorkspaceId,
  onWorkspaceChange,
  disabled = false,
  locale = 'en',
}: WorkspaceSwitcherProps) {
  return (
    <label className="drb-workspace-switcher">
      <span className="drb-visually-hidden">
        {locale === 'nl' ? 'Actieve werkruimte' : 'Active workspace'}
      </span>
      <select
        value={activeWorkspaceId}
        disabled={disabled || workspaces.length < 2}
        onChange={(event) => onWorkspaceChange?.(event.target.value)}
      >
        {workspaces.map((workspace) => (
          <option key={workspace.id} value={workspace.id}>
            {workspace.name}
            {workspace.type
              ? ` (${
                  locale === 'nl'
                    ? workspace.type === 'personal'
                      ? 'persoonlijk'
                      : 'team'
                    : workspace.type
                })`
              : ''}
          </option>
        ))}
      </select>
    </label>
  )
}
