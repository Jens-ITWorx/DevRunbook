import { describe, expect, it, vi } from 'vitest'

import {
  recordSimpleFlowMetric,
  type ProductMetricStore,
} from './product-metrics'

describe('simple-flow product metrics', () => {
  it('stores only bounded privacy-safe dimensions and buckets duration', async () => {
    const recordSimpleFlowMetricStore = vi.fn(async () => undefined)
    const store: ProductMetricStore = {
      recordSimpleFlowMetric: recordSimpleFlowMetricStore,
    }
    await recordSimpleFlowMetric(
      store,
      {
        userId: 'user-1',
        workspaceId: 'workspace-1',
        workspaceRole: 'editor',
        instanceRole: 'user',
      },
      {
        event: 'draft_created',
        taskSlug: 'root-cause-bugfix',
        durationMs: 45_000,
      },
    )
    expect(recordSimpleFlowMetricStore).toHaveBeenCalledWith({
      actorUserId: 'user-1',
      workspaceId: 'workspace-1',
      event: 'draft_created',
      taskSlug: 'root-cause-bugfix',
      durationBucket: '30s-2m',
    })
  })

  it('rejects unbounded or non-slug dimensions', async () => {
    const store: ProductMetricStore = {
      recordSimpleFlowMetric: vi.fn(async () => undefined),
    }
    expect(() =>
      recordSimpleFlowMetric(
        store,
        {
          userId: 'user-1',
          workspaceId: 'workspace-1',
          workspaceRole: 'editor',
          instanceRole: 'user',
        },
        { event: 'viewed', taskSlug: 'raw task text with spaces' },
      ),
    ).toThrowError(expect.objectContaining({ code: 'product_metric_invalid' }))
  })
})
