import {
  handleGenerateRun,
  handleListRuns,
} from '../compositions/composition-http'
import { authoritativeCompositionRouteDependencies } from '../compositions/composition-route-dependencies'

export const dynamic = 'force-dynamic'

export function POST(request: Request) {
  return handleGenerateRun(request, authoritativeCompositionRouteDependencies())
}

export function GET(request: Request) {
  return handleListRuns(request, authoritativeCompositionRouteDependencies())
}
