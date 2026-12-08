import { getSqlClient, closeDatabase } from './index'

const sql = getSqlClient()
const rows = await sql<{ count: number }[]>`
  select count(*)::int as count from drizzle.__drizzle_migrations
`
console.log(JSON.stringify({ migrationCount: rows[0]?.count ?? 0 }))
await closeDatabase()
