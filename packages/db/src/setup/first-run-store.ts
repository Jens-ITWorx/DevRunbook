import type {
  BuiltInPlaybookImportRecord,
  FirstRunOwner,
  FirstRunStore,
  FirstRunTransaction,
} from '@devrunbook/application'
import { DomainError } from '@devrunbook/domain'
import { eq } from 'drizzle-orm'

import { getDatabase } from '../index'
import {
  acquireBuiltInImportLock,
  persistBuiltInPlaybooks,
} from '../playbooks/built-in-importer'
import {
  auditEvents,
  instanceSettings,
  users,
  workspaceMemberships,
  workspaces,
} from '../schema'
import { trySetupAdvisoryLockQuery } from '../setup-lock'

export type PrevalidatedImportedPlaybookRecord = BuiltInPlaybookImportRecord

export interface FirstRunTransactionRunner {
  run<T>(
    records: readonly PrevalidatedImportedPlaybookRecord[],
    work: (transaction: FirstRunTransaction) => Promise<T>,
  ): Promise<T>
}

type Database = ReturnType<typeof getDatabase>
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

class DrizzleFirstRunTransaction implements FirstRunTransaction {
  constructor(
    private readonly transaction: Transaction,
    private readonly records: readonly PrevalidatedImportedPlaybookRecord[],
    private readonly now: () => Date,
  ) {}

  async acquireSetupLock(): Promise<boolean> {
    const result = await this.transaction.execute(trySetupAdvisoryLockQuery)
    return result[0]?.acquired === true
  }

  async isSetupComplete(): Promise<boolean> {
    const [row] = await this.transaction
      .select({ setupCompletedAt: instanceSettings.setupCompletedAt })
      .from(instanceSettings)
      .where(eq(instanceSettings.singleton, true))
      .limit(1)
    return row?.setupCompletedAt !== null && row?.setupCompletedAt !== undefined
  }

  async createOwner(owner: FirstRunOwner): Promise<{ id: string }> {
    const [row] = await this.transaction
      .insert(users)
      .values({
        email: owner.email,
        displayName: owner.displayName,
        passwordHash: owner.passwordHash,
        instanceRole: 'instance_owner',
        status: 'active',
      })
      .returning({ id: users.id })
    if (!row) throw new Error('Owner insert did not return a row')
    return row
  }

  async createPersonalWorkspace(input: {
    ownerId: string
    name: string
  }): Promise<{ id: string }> {
    const [row] = await this.transaction
      .insert(workspaces)
      .values({ name: input.name, type: 'personal' })
      .returning({ id: workspaces.id })
    if (!row) throw new Error('Workspace insert did not return a row')
    return row
  }

  async addOwnerMembership(input: {
    ownerId: string
    workspaceId: string
  }): Promise<void> {
    await this.transaction.insert(workspaceMemberships).values({
      userId: input.ownerId,
      workspaceId: input.workspaceId,
      role: 'owner',
    })
  }

  async importBuiltInPlaybooks(): Promise<{ imported: number }> {
    await acquireBuiltInImportLock(this.transaction)
    const result = await persistBuiltInPlaybooks(
      this.transaction,
      this.records,
      this.now,
    )
    return { imported: result.total }
  }

  async completeSetup(input: {
    ownerId: string
    configuration: Readonly<Record<string, unknown>>
    configurationDigest: string
  }): Promise<void> {
    const rows = await this.transaction
      .update(instanceSettings)
      .set({
        setupCompletedAt: this.now(),
        ownerUserId: input.ownerId,
        configJson: input.configuration,
        configDigest: input.configurationDigest,
        updatedAt: this.now(),
      })
      .where(eq(instanceSettings.singleton, true))
      .returning({ singleton: instanceSettings.singleton })
    if (rows.length !== 1) {
      throw new DomainError(
        'setup_state_missing',
        'First-run settings singleton is missing',
      )
    }
  }

  async appendAuditEvent(input: {
    actorUserId: string
    workspaceId: string
    action: 'instance.setup.completed'
  }): Promise<void> {
    await this.transaction.insert(auditEvents).values({
      actorUserId: input.actorUserId,
      workspaceId: input.workspaceId,
      action: input.action,
      resourceType: 'instance',
      resourceId: input.actorUserId,
      outcome: 'success',
      metadataJson: {},
    })
  }
}

export class DrizzleFirstRunTransactionRunner implements FirstRunTransactionRunner {
  constructor(
    private readonly database: Database = getDatabase(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  run<T>(
    records: readonly PrevalidatedImportedPlaybookRecord[],
    work: (transaction: FirstRunTransaction) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction(async (databaseTransaction) => {
      const transaction = new DrizzleFirstRunTransaction(
        databaseTransaction,
        records,
        this.now,
      )
      if (!(await transaction.acquireSetupLock())) {
        throw new DomainError(
          'setup_in_progress',
          'Another first-run setup transaction is in progress',
        )
      }
      return work(transaction)
    })
  }
}

export class DrizzleFirstRunStore implements FirstRunStore {
  constructor(
    private readonly records: readonly PrevalidatedImportedPlaybookRecord[],
    private readonly runner: FirstRunTransactionRunner = new DrizzleFirstRunTransactionRunner(),
  ) {}

  withSetupLock<T>(
    work: (transaction: FirstRunTransaction) => Promise<T>,
  ): Promise<T> {
    return this.runner.run(this.records, work)
  }
}
