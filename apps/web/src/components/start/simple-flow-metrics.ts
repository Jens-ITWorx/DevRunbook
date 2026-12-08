type SimpleFlowClientEvent =
  'viewed' | 'draft_created' | 'advanced_opened' | 'generation_requested'

export function recordSimpleFlowMetric(
  event: SimpleFlowClientEvent,
  taskSlug?: string,
  durationMs?: number,
): void {
  void fetch('/api/v1/product-metrics/simple-flow', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event, taskSlug, durationMs }),
    keepalive: true,
  }).catch(() => {
    // Optional measurement must never block or alter the governed task flow.
  })
}
