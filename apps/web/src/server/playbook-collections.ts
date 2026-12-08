import {
  createPlaybookCollection,
  listPlaybookCollections,
  mutatePlaybookCollectionItem,
  type ActorContext,
} from '@devrunbook/application'
import { DrizzlePlaybookCollectionStore } from '@devrunbook/db'

let productionStore: DrizzlePlaybookCollectionStore | undefined

function store(): DrizzlePlaybookCollectionStore {
  productionStore ??= new DrizzlePlaybookCollectionStore()
  return productionStore
}

export function listPersonalPlaybookCollections(actor: ActorContext) {
  return listPlaybookCollections(store(), actor)
}

export function createPersonalPlaybookCollection(
  actor: ActorContext,
  input: { readonly name: unknown; readonly description?: unknown },
) {
  return createPlaybookCollection(store(), { actor, ...input })
}

export function persistPlaybookCollectionItem(input: {
  readonly actor: ActorContext
  readonly collectionId: string
  readonly playbookId: string
  readonly mutation: 'add' | 'remove'
}) {
  return mutatePlaybookCollectionItem(store(), input)
}
