import type { ReactNode } from 'react'

import { AuthenticatedAppLayout } from '../_authenticated/authenticated-app-layout'

export default function AccountLayout({
  children,
}: {
  readonly children: ReactNode
}) {
  return (
    <AuthenticatedAppLayout
      activeNavigationId="account"
      loginReturnTo="/account"
      requestPath="/account"
    >
      {children}
    </AuthenticatedAppLayout>
  )
}
