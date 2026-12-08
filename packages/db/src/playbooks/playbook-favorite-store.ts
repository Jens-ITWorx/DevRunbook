import type {
  PlaybookFavoriteMutation,
  PlaybookFavoriteStore,
} from '@devrunbook/application'
import { and, eq, or } from 'drizzle-orm'

import { getDatabase } from '../index'
import { favorites, playbooks } from '../schema'

type Database = ReturnType<typeof getDatabase>
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]
type QueryExecutor = Pick<Database, 'select'>

export interface FavoriteTarget {
  readonly workspaceId: string
  readonly playbookId: string
}

export function buildAccessibleFavoriteTargetQuery(
  database: QueryExecutor,
  target: FavoriteTarget,
) {
  return database
    .select({ id: playbooks.id })
    .from(playbooks)
    .where(
      and(
        eq(playbooks.id, target.playbookId),
        or(
          eq(playbooks.sourceType, 'built_in'),
          eq(playbooks.workspaceId, target.workspaceId),
        ),
      ),
    )
    .limit(1)
}

export interface PlaybookFavoriteTransaction {
  targetIsAccessible(target: FavoriteTarget): Promise<boolean>
  add(input: FavoriteTarget & { readonly userId: string }): Promise<void>
  remove(input: FavoriteTarget & { readonly userId: string }): Promise<void>
}

export interface PlaybookFavoriteTransactionRunner {
  run<T>(
    work: (transaction: PlaybookFavoriteTransaction) => Promise<T>,
  ): Promise<T>
}

class DrizzlePlaybookFavoriteTransaction implements PlaybookFavoriteTransaction {
  constructor(private readonly transaction: Transaction) {}

  async targetIsAccessible(target: FavoriteTarget): Promise<boolean> {
    const [row] = await buildAccessibleFavoriteTargetQuery(
      this.transaction,
      target,
    )
    return Boolean(row)
  }

  async add(
    input: FavoriteTarget & { readonly userId: string },
  ): Promise<void> {
    await this.transaction.insert(favorites).values(input).onConflictDoNothing()
  }

  async remove(
    input: FavoriteTarget & { readonly userId: string },
  ): Promise<void> {
    await this.transaction
      .delete(favorites)
      .where(
        and(
          eq(favorites.workspaceId, input.workspaceId),
          eq(favorites.userId, input.userId),
          eq(favorites.playbookId, input.playbookId),
        ),
      )
  }
}

export class DrizzlePlaybookFavoriteTransactionRunner implements PlaybookFavoriteTransactionRunner {
  constructor(private readonly database: Database = getDatabase()) {}

  run<T>(
    work: (transaction: PlaybookFavoriteTransaction) => Promise<T>,
  ): Promise<T> {
    return this.database.transaction((transaction) =>
      work(new DrizzlePlaybookFavoriteTransaction(transaction)),
    )
  }
}

export class DrizzlePlaybookFavoriteStore implements PlaybookFavoriteStore {
  constructor(
    private readonly runner: PlaybookFavoriteTransactionRunner = new DrizzlePlaybookFavoriteTransactionRunner(),
  ) {}

  mutateFavorite(input: {
    readonly workspaceId: string
    readonly userId: string
    readonly playbookId: string
    readonly mutation: PlaybookFavoriteMutation
  }): Promise<boolean> {
    return this.runner.run(async (transaction) => {
      const target = {
        workspaceId: input.workspaceId,
        playbookId: input.playbookId,
      }
      if (!(await transaction.targetIsAccessible(target))) return false
      if (input.mutation === 'add') await transaction.add(input)
      else await transaction.remove(input)
      return true
    })
  }
}
