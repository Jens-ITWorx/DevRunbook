import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { fileURLToPath } from 'node:url'
import { closeDatabase, getDatabase } from './index'

await migrate(getDatabase(), {
  migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)),
})
await closeDatabase()
