import type {
  InvitationStore,
  InvitationTransaction,
} from '@devrunbook/application'
import { InvitationError } from '@devrunbook/application'
import { and, eq, gt, ilike, isNull } from 'drizzle-orm'

import { getDatabase } from '../index'
import {
  auditEvents,
  invitations,
  users,
  workspaceMemberships,
  workspaces,
} from '../schema'

type Database = ReturnType<typeof getDatabase>
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

class DrizzleInvitationTransaction implements InvitationTransaction {
  constructor(private readonly transaction: Transaction) {}

  async create(input: Parameters<InvitationTransaction['create']>[0]) {
    const [actor] = await this.transaction
      .select({ role: users.instanceRole })
      .from(users)
      .where(
        and(
          eq(users.id, input.actorUserId),
          eq(users.status, 'active'),
          isNull(users.deletedAt),
        ),
      )
      .limit(1)
    if (!actor || !['instance_owner', 'instance_admin'].includes(actor.role)) {
      throw new InvitationError('invalid_invitation')
    }
    if (input.workspaceId) {
      const [membership] = await this.transaction
        .select({ role: workspaceMemberships.role })
        .from(workspaceMemberships)
        .innerJoin(
          workspaces,
          eq(workspaces.id, workspaceMemberships.workspaceId),
        )
        .where(
          and(
            eq(workspaceMemberships.userId, input.actorUserId),
            eq(workspaceMemberships.workspaceId, input.workspaceId),
            eq(workspaceMemberships.role, 'owner'),
            isNull(workspaces.deletedAt),
          ),
        )
        .limit(1)
      if (!membership) throw new InvitationError('invalid_invitation')
    }
    const [existingUser] = await this.transaction
      .select({ id: users.id })
      .from(users)
      .where(and(ilike(users.email, input.email), isNull(users.deletedAt)))
      .limit(1)
    if (existingUser) throw new InvitationError('invitation_conflict')
    const [row] = await this.transaction
      .insert(invitations)
      .values({
        email: input.email,
        tokenHash: input.tokenHash,
        instanceRole: input.instanceRole,
        workspaceId: input.workspaceId,
        workspaceRole: input.workspaceRole,
        expiresAt: input.expiresAt,
        createdBy: input.actorUserId,
      })
      .returning({
        id: invitations.id,
        email: invitations.email,
        expiresAt: invitations.expiresAt,
      })
    if (!row) throw new Error('Invitation insert did not return a row')
    await this.transaction.insert(auditEvents).values({
      actorUserId: input.actorUserId,
      workspaceId: input.workspaceId,
      action: 'invitation.created',
      resourceType: 'invitation',
      resourceId: row.id,
      outcome: 'success',
      metadataJson: { instanceRole: input.instanceRole },
    })
    return row
  }

  async consume(input: Parameters<InvitationTransaction['consume']>[0]) {
    const [invitation] = await this.transaction
      .select()
      .from(invitations)
      .where(
        and(
          eq(invitations.tokenHash, input.tokenHash),
          isNull(invitations.acceptedAt),
          gt(invitations.expiresAt, input.acceptedAt),
        ),
      )
      .limit(1)
      .for('update')
    if (!invitation) return null
    const [existingUser] = await this.transaction
      .select({ id: users.id })
      .from(users)
      .where(and(ilike(users.email, invitation.email), isNull(users.deletedAt)))
      .limit(1)
    if (existingUser) throw new InvitationError('invitation_conflict')
    const [user] = await this.transaction
      .insert(users)
      .values({
        email: invitation.email,
        displayName: input.displayName,
        passwordHash: input.passwordHash,
        emailVerified: true,
        instanceRole: invitation.instanceRole,
        status: 'active',
      })
      .returning({ id: users.id })
    if (!user) throw new Error('Invitation user insert did not return a row')
    const [personalWorkspace] = await this.transaction
      .insert(workspaces)
      .values({ name: `${input.displayName}'s workspace`, type: 'personal' })
      .returning({ id: workspaces.id })
    if (!personalWorkspace) {
      throw new Error('Invitation workspace insert did not return a row')
    }
    await this.transaction.insert(workspaceMemberships).values({
      userId: user.id,
      workspaceId: personalWorkspace.id,
      role: 'owner',
    })
    if (invitation.workspaceId && invitation.workspaceRole) {
      await this.transaction.insert(workspaceMemberships).values({
        userId: user.id,
        workspaceId: invitation.workspaceId,
        role: invitation.workspaceRole,
      })
    }
    const accepted = await this.transaction
      .update(invitations)
      .set({ acceptedAt: input.acceptedAt })
      .where(
        and(eq(invitations.id, invitation.id), isNull(invitations.acceptedAt)),
      )
      .returning({ id: invitations.id })
    if (accepted.length !== 1) return null
    await this.transaction.insert(auditEvents).values([
      {
        actorUserId: user.id,
        workspaceId: invitation.workspaceId,
        action: 'invitation.accepted',
        resourceType: 'invitation',
        resourceId: invitation.id,
        outcome: 'success',
        metadataJson: {},
      },
      {
        actorUserId: user.id,
        workspaceId: personalWorkspace.id,
        action: 'user.created',
        resourceType: 'user',
        resourceId: user.id,
        outcome: 'success',
        metadataJson: { source: 'invitation' },
      },
    ])
    return { userId: user.id }
  }
}

export class DrizzleInvitationStore implements InvitationStore {
  constructor(private readonly database: Database = getDatabase()) {}

  async isConsumable(tokenHash: string, now: Date): Promise<boolean> {
    const [row] = await this.database
      .select({ id: invitations.id })
      .from(invitations)
      .where(
        and(
          eq(invitations.tokenHash, tokenHash),
          isNull(invitations.acceptedAt),
          gt(invitations.expiresAt, now),
        ),
      )
      .limit(1)
    return Boolean(row)
  }

  transaction<T>(work: (transaction: InvitationTransaction) => Promise<T>) {
    return this.database.transaction((transaction) =>
      work(new DrizzleInvitationTransaction(transaction)),
    )
  }
}
