import type { ReactNode } from 'react'

export interface AppNavigationItem {
  readonly id: string
  readonly label: string
  readonly href: string
  readonly icon?: ReactNode
  readonly mobile?: boolean
  readonly badge?: string
}

export interface WorkspaceOption {
  readonly id: string
  readonly name: string
  readonly type?: 'personal' | 'team'
}

export interface ActorPresentation {
  readonly displayName: string
  readonly email: string
  readonly initials?: string
  readonly role?: string
}
