import {
  handleCreateRepository,
  handleListRepositories,
} from './repository-http'
import { repositoryRouteDependencies } from './repository-route-dependencies'

export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  return handleListRepositories(request, repositoryRouteDependencies())
}

export function POST(request: Request) {
  return handleCreateRepository(request, repositoryRouteDependencies())
}
