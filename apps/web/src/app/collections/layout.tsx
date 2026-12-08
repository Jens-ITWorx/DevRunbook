import type { ReactNode } from 'react'

import { AuthenticatedAppLayout } from '../_authenticated/authenticated-app-layout'
import { authenticatedCommands } from '../_authenticated/authenticated-app-presentation'

export const dynamic = 'force-dynamic'

export default function CollectionsLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <AuthenticatedAppLayout
      requestPath="/collections"
      loginReturnTo="/collections"
      activeNavigationId="collections"
      commands={authenticatedCommands}
    >
      {children}
    </AuthenticatedAppLayout>
  )
}
