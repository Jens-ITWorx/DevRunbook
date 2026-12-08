import type { ReactNode } from 'react'
import type { Metadata } from 'next'

import { AuthenticatedAppLayout } from '../_authenticated/authenticated-app-layout'
import { authenticatedCommands } from '../_authenticated/authenticated-app-presentation'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Beheer' }

export default function ManagementLayout({
  children,
}: {
  readonly children: ReactNode
}) {
  return (
    <AuthenticatedAppLayout
      activeNavigationId="management"
      requestPath="/management"
      loginReturnTo="/management"
      commands={authenticatedCommands}
    >
      {children}
    </AuthenticatedAppLayout>
  )
}
