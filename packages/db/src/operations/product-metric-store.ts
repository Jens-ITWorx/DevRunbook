import type {
  ProductMetricStore,
  SimpleFlowEvent,
} from '@devrunbook/application'

import { getSqlClient } from '../index'

export class PostgresProductMetricStore implements ProductMetricStore {
  async recordSimpleFlowMetric(input: {
    readonly actorUserId: string
    readonly workspaceId: string
    readonly event: SimpleFlowEvent
    readonly taskSlug: string | null
    readonly durationBucket: string | null
  }): Promise<void> {
    const sql = getSqlClient()
    await sql`
      insert into audit_events (
        actor_user_id, workspace_id, action, resource_type,
        resource_id, outcome, metadata_json
      ) values (
        ${input.actorUserId}, ${input.workspaceId},
        ${`product.simple_flow.${input.event}`}, 'product_metric', null,
        'success',
        ${JSON.stringify({
          taskSlug: input.taskSlug,
          durationBucket: input.durationBucket,
        })}::jsonb
      )
    `
  }
}
