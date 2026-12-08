import { recordSimpleFlowMetric } from '@devrunbook/application'
import { PostgresProductMetricStore } from '@devrunbook/db'

export function getProductMetricServer() {
  const store = new PostgresProductMetricStore()
  return { record: recordSimpleFlowMetric.bind(null, store) }
}

export type ProductMetricServer = ReturnType<typeof getProductMetricServer>
