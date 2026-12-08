import { readRuntimeReadiness } from '@/server/health-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  const result = await readRuntimeReadiness(process.env)
  return result.ready
    ? Response.json({ status: 'ready' })
    : Response.json(
        { status: 'not-ready', reason: result.reason },
        { status: 503 },
      )
}
