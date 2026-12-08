import { DomainError } from '@devrunbook/domain'

import type { ActorContext } from '../auth/workspace-authorization'

export const simpleFlowEvents = [
  'viewed',
  'draft_created',
  'advanced_opened',
  'generation_requested',
] as const

export type SimpleFlowEvent = (typeof simpleFlowEvents)[number]

export interface ProductMetricStore {
  recordSimpleFlowMetric(input: {
    readonly actorUserId: string
    readonly workspaceId: string
    readonly event: SimpleFlowEvent
    readonly taskSlug: string | null
    readonly durationBucket: string | null
  }): Promise<void>
}

function durationBucket(durationMs: number | null): string | null {
  if (durationMs === null) return null
  if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 86_400_000)
    throw new DomainError('product_metric_invalid', 'Duration is invalid')
  if (durationMs < 30_000) return 'under-30s'
  if (durationMs < 120_000) return '30s-2m'
  if (durationMs < 300_000) return '2m-5m'
  return 'over-5m'
}

export function recordSimpleFlowMetric(
  store: ProductMetricStore,
  actor: ActorContext,
  input: {
    readonly event: SimpleFlowEvent
    readonly taskSlug?: string
    readonly durationMs?: number
  },
): Promise<void> {
  if (!actor.workspaceId || !actor.userId) {
    throw new DomainError('workspace_access_denied', 'Workspace access denied')
  }
  const taskSlug = input.taskSlug?.trim() || null
  if (taskSlug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(taskSlug)) {
    throw new DomainError('product_metric_invalid', 'Task slug is invalid')
  }
  return store.recordSimpleFlowMetric({
    actorUserId: actor.userId,
    workspaceId: actor.workspaceId,
    event: input.event,
    taskSlug,
    durationBucket: durationBucket(input.durationMs ?? null),
  })
}
