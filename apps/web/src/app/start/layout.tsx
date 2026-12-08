import type { ReactNode } from 'react'
import type { Metadata } from 'next'

import { AuthenticatedAppLayout } from '../_authenticated/authenticated-app-layout'
import { authenticatedCommands } from '../_authenticated/authenticated-app-presentation'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Nieuwe taak' }

export default function StartLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <AuthenticatedAppLayout
      requestPath="/start"
      loginReturnTo="/start"
      activeNavigationId="home"
      commands={authenticatedCommands}
    >
      {children}
    </AuthenticatedAppLayout>
  )
}
