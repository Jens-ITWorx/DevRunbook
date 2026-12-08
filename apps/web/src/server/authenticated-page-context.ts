import type { ActorContext } from '@devrunbook/application'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'

import {
  AuthenticatedWorkspaceContextError,
  resolveAuthenticatedWorkspaceContext,
} from './authenticated-workspace-context'

export async function resolveAuthenticatedPageContext(
  pathname: string,
): Promise<ActorContext> {
  try {
    return await resolveAuthenticatedWorkspaceContext(
      new Request(new URL(pathname, 'http://devrunbook.local'), {
        headers: await headers(),
      }),
    )
  } catch (error) {
    if (
      error instanceof AuthenticatedWorkspaceContextError &&
      error.code === 'authentication_required'
    ) {
      redirect(`/login?returnTo=${encodeURIComponent(pathname)}`)
    }
    throw error
  }
}
