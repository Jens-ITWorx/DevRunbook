import { handlePlaybookImport } from './playbook-import-http'
import { playbookImportRouteDependencies } from './playbook-import-route-dependencies'

export const dynamic = 'force-dynamic'

export function POST(request: Request) {
  return handlePlaybookImport(request, playbookImportRouteDependencies())
}
