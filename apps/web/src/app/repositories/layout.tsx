import type { ActorContext } from '@devrunbook/application'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'

import type { CommandPaletteItem } from '../../components/command-palette/command-model'
import { getRepositoryProfileServer } from '../../server/repository-profiles'
import { AuthenticatedAppLayout } from '../_authenticated/authenticated-app-layout'
import { authenticatedCommands } from '../_authenticated/authenticated-app-presentation'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Projecten' }

async function loadRepositoryCommands(
  actor: ActorContext,
): Promise<readonly CommandPaletteItem[]> {
  const staticCommands: readonly CommandPaletteItem[] = [
    ...authenticatedCommands,
    ...(actor.workspaceRole === 'viewer'
      ? []
      : [
          {
            id: 'repository-add',
            label: 'Add repository profile',
            description:
              'Create reusable repository context without a Gitea connection',
            href: '/repositories/new',
            keywords: ['manual', 'profile'],
          },
        ]),
  ]
  try {
    const page = await getRepositoryProfileServer().list(actor, { limit: 50 })
    return [
      ...staticCommands,
      ...page.items.map((repository) => ({
        id: `repository-${repository.id}`,
        label: repository.displayName,
        description: `Open ${repository.sourceType} repository profile`,
        href: `/repositories/${encodeURIComponent(repository.id)}`,
        keywords: [
          'repository',
          repository.sourceType,
          repository.archived ? 'archived' : 'active',
          repository.defaultBranch ?? '',
        ],
      })),
    ]
  } catch {
    return staticCommands
  }
}

export default function RepositoriesLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <AuthenticatedAppLayout
      requestPath="/repositories"
      loginReturnTo="/repositories"
      activeNavigationId="repositories"
      loadCommands={loadRepositoryCommands}
    >
      {children}
    </AuthenticatedAppLayout>
  )
}
