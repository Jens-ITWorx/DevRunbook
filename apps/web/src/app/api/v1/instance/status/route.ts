import { readInstanceStatus } from '@/server/instance-service'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const status = await readInstanceStatus(
      process.env.MAINTENANCE_MODE === 'true',
    )
    return Response.json({
      ...status,
      applicationVersion: '0.1.0',
      warnings: [],
    })
  } catch {
    return Response.json({
      state: 'recovery_required',
      setupRequired: true,
      schemaVersion: 'unknown',
      applicationVersion: '0.1.0',
      warnings: ['Database state is unavailable'],
    })
  }
}
