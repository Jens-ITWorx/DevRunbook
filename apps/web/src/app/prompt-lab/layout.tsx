import type { ActorContext } from '@devrunbook/application'
import type { ReactNode } from 'react'

import type { CommandPaletteItem } from '../../components/command-palette/command-model'
import { getPrivatePlaybookServer } from '../../server/private-playbooks'
import { AuthenticatedAppLayout } from '../_authenticated/authenticated-app-layout'
import { authenticatedCommands } from '../_authenticated/authenticated-app-presentation'

export const dynamic = 'force-dynamic'

async function loadPromptLabCommands(
  actor: ActorContext,
): Promise<readonly CommandPaletteItem[]> {
  const commands: CommandPaletteItem[] = [...authenticatedCommands]
  try {
    const drafts = await getPrivatePlaybookServer().list(actor)
    commands.push(
      ...drafts.map((draft) => ({
        id: `private-playbook-${draft.versionId}`,
        label: draft.title,
        description: `Open private ${draft.lifecycle} v${draft.semanticVersion} in Prompt Lab`,
        href: `/prompt-lab/${encodeURIComponent(draft.versionId)}`,
        keywords: ['prompt lab', 'private', draft.slug, draft.lifecycle],
      })),
    )
  } catch {
    // Stable navigation remains available while private package storage degrades.
  }
  return commands
}

export default function PromptLabLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <AuthenticatedAppLayout
      requestPath="/prompt-lab"
      loginReturnTo="/prompt-lab"
      activeNavigationId="prompt-lab"
      loadCommands={loadPromptLabCommands}
    >
      {children}
    </AuthenticatedAppLayout>
  )
}
