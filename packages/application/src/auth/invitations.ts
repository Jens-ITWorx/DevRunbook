import { randomBytes } from 'node:crypto'

import type { TokenDigester } from './token-digest'

export type InvitationInstanceRole = 'instance_admin' | 'user'
export type InvitationWorkspaceRole = 'owner' | 'editor' | 'viewer'

export interface InvitationRecord {
  readonly id: string
  readonly email: string
  readonly expiresAt: Date
}

export interface InvitationTransaction {
  create(input: {
    readonly actorUserId: string
    readonly email: string
    readonly tokenHash: string
    readonly instanceRole: InvitationInstanceRole
    readonly workspaceId: string | null
    readonly workspaceRole: InvitationWorkspaceRole | null
    readonly expiresAt: Date
  }): Promise<InvitationRecord>
  consume(input: {
    readonly tokenHash: string
    readonly displayName: string
    readonly passwordHash: string
    readonly acceptedAt: Date
  }): Promise<{ readonly userId: string } | null>
}

export interface InvitationStore {
  isConsumable(tokenHash: string, now: Date): Promise<boolean>
  transaction<T>(
    work: (transaction: InvitationTransaction) => Promise<T>,
  ): Promise<T>
}

export class InvitationError extends Error {
  constructor(readonly code: 'invalid_invitation' | 'invitation_conflict') {
    super(
      code === 'invalid_invitation'
        ? 'Invitation is invalid'
        : 'Invitation conflicts with existing identity data',
    )
    this.name = 'InvitationError'
  }
}

export async function issueInvitation(
  dependencies: {
    readonly store: InvitationStore
    readonly digester: TokenDigester
    readonly publicBaseUrl: string
    readonly now?: () => Date
    readonly generateToken?: () => string
  },
  input: {
    readonly actorUserId: string
    readonly email: string
    readonly instanceRole: InvitationInstanceRole
    readonly workspaceId?: string | null
    readonly workspaceRole?: InvitationWorkspaceRole | null
  },
): Promise<InvitationRecord & { readonly inviteUrl: string }> {
  const now = (dependencies.now ?? (() => new Date()))()
  const rawToken = (
    dependencies.generateToken ?? (() => randomBytes(32).toString('base64url'))
  )()
  const workspaceId = input.workspaceId ?? null
  const workspaceRole = input.workspaceRole ?? null
  if ((workspaceId === null) !== (workspaceRole === null)) {
    throw new InvitationError('invalid_invitation')
  }
  const invitation = await dependencies.store.transaction((transaction) =>
    transaction.create({
      actorUserId: input.actorUserId,
      email: input.email.trim().toLowerCase(),
      tokenHash: dependencies.digester.digest(rawToken),
      instanceRole: input.instanceRole,
      workspaceId,
      workspaceRole,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1_000),
    }),
  )
  const inviteUrl = new URL('/accept-invitation', dependencies.publicBaseUrl)
  inviteUrl.hash = new URLSearchParams({ token: rawToken }).toString()
  return Object.freeze({ ...invitation, inviteUrl: inviteUrl.toString() })
}

export async function acceptInvitation(
  dependencies: {
    readonly store: InvitationStore
    readonly digester: TokenDigester
    readonly now?: () => Date
  },
  input: {
    readonly rawToken: string
    readonly displayName: string
    readonly passwordHash: string
  },
) {
  const result = await dependencies.store.transaction((transaction) =>
    transaction.consume({
      tokenHash: dependencies.digester.digest(input.rawToken),
      displayName: input.displayName.trim(),
      passwordHash: input.passwordHash,
      acceptedAt: (dependencies.now ?? (() => new Date()))(),
    }),
  )
  if (!result) throw new InvitationError('invalid_invitation')
  return result
}

export function isInvitationConsumable(
  dependencies: {
    readonly store: InvitationStore
    readonly digester: TokenDigester
    readonly now?: () => Date
  },
  rawToken: string,
) {
  return dependencies.store.isConsumable(
    dependencies.digester.digest(rawToken),
    (dependencies.now ?? (() => new Date()))(),
  )
}
