import { OperationsDashboard } from '../../components/operations/operations-dashboard'
import { resolveAuthenticatedPageContext } from '../../server/authenticated-page-context'
import { getOperationsServer } from '../../server/operations'
import { cookies, headers } from 'next/headers'
import { detectLocale } from '../../components/presentation/presentation-model'

export const dynamic = 'force-dynamic'

export default async function OperationsPage() {
  const actor = await resolveAuthenticatedPageContext('/operations')
  const locale = detectLocale(
    (await cookies()).get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  const service = getOperationsServer()
  try {
    const [jobs, auditEvents, systemStatus] = await Promise.all([
      service.listJobs(actor, { limit: 25 }),
      service.listAuditEvents(actor, { limit: 25 }),
      service.systemStatus(actor),
    ])
    return (
      <OperationsDashboard
        locale={locale}
        jobs={jobs.items.map((item) => ({
          ...item,
          updatedAt: item.updatedAt.toISOString(),
        }))}
        auditEvents={auditEvents.items.map((item) => ({
          id: item.id,
          action: item.action,
          resourceType: item.resourceType,
          outcome: item.outcome,
          occurredAt: item.occurredAt.toISOString(),
        }))}
        canRetry={
          actor.instanceRole !== 'user' || actor.workspaceRole !== 'viewer'
        }
        systemStatus={{
          ...systemStatus,
          lastGiteaSyncAt: systemStatus.lastGiteaSyncAt?.toISOString() ?? null,
          lastObservedBackupAt:
            systemStatus.lastObservedBackupAt?.toISOString() ?? null,
        }}
      />
    )
  } catch {
    return (
      <OperationsDashboard
        locale={locale}
        jobs={[]}
        auditEvents={[]}
        canRetry={false}
        systemStatus={null}
        degradedMessage={
          locale === 'nl'
            ? 'De databasewachtrij en controlehistoriek zijn tijdelijk niet beschikbaar.'
            : 'The database-backed queue and audit history are temporarily unavailable.'
        }
      />
    )
  }
}
