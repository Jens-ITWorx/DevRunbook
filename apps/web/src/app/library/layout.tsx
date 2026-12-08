import type { ActorContext } from '@devrunbook/application'
import type { Metadata } from 'next'
import type { ReactNode } from 'react'

import type { CommandPaletteItem } from '../../components/command-palette/command-palette'
import { searchPlaybooks } from '../../lib/built-in-playbooks'
import { AuthenticatedAppLayout } from '../_authenticated/authenticated-app-layout'
import { authenticatedCommands } from '../_authenticated/authenticated-app-presentation'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Taakbibliotheek' }

async function loadLibraryCommands(
  actor: ActorContext,
): Promise<readonly CommandPaletteItem[]> {
  const playbooks = await searchPlaybooks(
    { sort: 'title' },
    { workspaceId: actor.workspaceId, userId: actor.userId },
  )
  return [
    ...authenticatedCommands,
    ...playbooks.map((playbook) => ({
      id: `playbook-${playbook.id}`,
      label: playbook.title,
      description: playbook.summary,
      href: `/library/${playbook.slug}`,
      keywords: [
        playbook.category,
        playbook.type,
        playbook.riskTier,
        ...playbook.stacks,
      ],
    })),
  ]
}

export default function LibraryLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <AuthenticatedAppLayout
      requestPath="/library"
      loginReturnTo="/library"
      activeNavigationId="library"
      loadCommands={loadLibraryCommands}
    >
      {children}
    </AuthenticatedAppLayout>
  )
}
