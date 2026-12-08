import type { ReactNode } from 'react'

import { AuthenticatedAppLayout } from '../_authenticated/authenticated-app-layout'
import { authenticatedCommands } from '../_authenticated/authenticated-app-presentation'

export const dynamic = 'force-dynamic'

export default function OperationsLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <AuthenticatedAppLayout
      activeNavigationId="operations"
      requestPath="/operations"
      loginReturnTo="/operations"
      commands={authenticatedCommands}
    >
      {children}
    </AuthenticatedAppLayout>
  )
}
