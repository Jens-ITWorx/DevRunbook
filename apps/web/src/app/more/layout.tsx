import type { ReactNode } from 'react'
import type { Metadata } from 'next'

import { AuthenticatedAppLayout } from '../_authenticated/authenticated-app-layout'
import { authenticatedCommands } from '../_authenticated/authenticated-app-presentation'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Hulpmiddelen' }

export default function MoreLayout({
  children,
}: {
  readonly children: ReactNode
}) {
  return (
    <AuthenticatedAppLayout
      activeNavigationId="more"
      requestPath="/more"
      loginReturnTo="/more"
      commands={authenticatedCommands}
    >
      {children}
    </AuthenticatedAppLayout>
  )
}
