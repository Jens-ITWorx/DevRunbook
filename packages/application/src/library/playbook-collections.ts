import { DomainError } from '@devrunbook/domain'

import type { ActorContext } from '../auth/workspace-authorization'

export interface PlaybookCollection {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly itemCount: number
  readonly playbookIds: readonly string[]
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface PlaybookCollectionStore {
  list(input: {
    readonly workspaceId: string
    readonly createdBy: string
  }): Promise<readonly PlaybookCollection[]>
  create(input: {
    readonly workspaceId: string
    readonly createdBy: string
    readonly name: string
    readonly description: string
  }): Promise<PlaybookCollection | 'duplicate'>
  mutateItem(input: {
    readonly workspaceId: string
    readonly createdBy: string
    readonly collectionId: string
    readonly playbookId: string
    readonly mutation: 'add' | 'remove'
  }): Promise<boolean>
}

export interface CreatePlaybookCollectionInput {
  readonly actor: Pick<ActorContext, 'userId' | 'workspaceId'>
  readonly name: unknown
  readonly description?: unknown
}

function normalizeName(value: unknown): string {
  if (typeof value !== 'string') {
    throw new DomainError(
      'collection_name_invalid',
      'Collection name must be text',
    )
  }
  const name = value.trim()
  const hasControlCharacter = [...name].some((character) => {
    const code = character.codePointAt(0) ?? 0
    return code <= 31 || code === 127
  })
  if (name.length < 1 || name.length > 80 || hasControlCharacter) {
    throw new DomainError(
      'collection_name_invalid',
      'Collection name must contain 1 to 80 visible characters',
    )
  }
  return name
}

function normalizeDescription(value: unknown): string {
  if (value === undefined) return ''
  if (typeof value !== 'string') {
    throw new DomainError(
      'collection_description_invalid',
      'Collection description must be text',
    )
  }
  const description = value.trim()
  if (
    description.length > 500 ||
    [...description].some((character) => character.codePointAt(0) === 0)
  ) {
    throw new DomainError(
      'collection_description_invalid',
      'Collection description must not exceed 500 characters',
    )
  }
  return description
}

export function listPlaybookCollections(
  store: PlaybookCollectionStore,
  actor: Pick<ActorContext, 'userId' | 'workspaceId'>,
): Promise<readonly PlaybookCollection[]> {
  return store.list({
    workspaceId: actor.workspaceId,
    createdBy: actor.userId,
  })
}

export async function createPlaybookCollection(
  store: PlaybookCollectionStore,
  input: CreatePlaybookCollectionInput,
): Promise<PlaybookCollection> {
  const created = await store.create({
    workspaceId: input.actor.workspaceId,
    createdBy: input.actor.userId,
    name: normalizeName(input.name),
    description: normalizeDescription(input.description),
  })
  if (created === 'duplicate') {
    throw new DomainError(
      'collection_name_conflict',
      'A personal collection with this name already exists',
    )
  }
  return created
}

export async function mutatePlaybookCollectionItem(
  store: PlaybookCollectionStore,
  input: {
    readonly actor: Pick<ActorContext, 'userId' | 'workspaceId'>
    readonly collectionId: string
    readonly playbookId: string
    readonly mutation: 'add' | 'remove'
  },
): Promise<void> {
  const accessible = await store.mutateItem({
    workspaceId: input.actor.workspaceId,
    createdBy: input.actor.userId,
    collectionId: input.collectionId,
    playbookId: input.playbookId,
    mutation: input.mutation,
  })
  if (!accessible) {
    throw new DomainError(
      'collection_target_not_found',
      'Collection or playbook was not found in the authorized workspace',
    )
  }
}
