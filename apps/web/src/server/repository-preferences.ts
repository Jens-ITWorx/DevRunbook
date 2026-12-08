import {
  listRepositoryPreferences,
  setRepositoryPreference,
} from '@devrunbook/application'
import { PostgresRepositoryPreferenceStore } from '@devrunbook/db'

export function getRepositoryPreferenceServer() {
  const store = new PostgresRepositoryPreferenceStore()
  return {
    list: listRepositoryPreferences.bind(null, store),
    set: setRepositoryPreference.bind(null, store),
  }
}

export type RepositoryPreferenceServer = ReturnType<
  typeof getRepositoryPreferenceServer
>
