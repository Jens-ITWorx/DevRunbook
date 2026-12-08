import { describe, expect, it } from 'vitest'

import { assertBenchmarkDatabase, percentile } from './performance-benchmark'

describe('release performance benchmark safety', () => {
  it('requires both an isolated suffix and explicit acknowledgement', () => {
    expect(() =>
      assertBenchmarkDatabase(
        'devrunbook_benchmark',
        'isolated-benchmark-database',
      ),
    ).not.toThrow()
    expect(() =>
      assertBenchmarkDatabase('devrunbook', 'isolated-benchmark-database'),
    ).toThrow('_benchmark')
    expect(() =>
      assertBenchmarkDatabase('devrunbook_benchmark', undefined),
    ).toThrow('DEVRUNBOOK_PERFORMANCE_ACK')
  })

  it('uses nearest-rank percentiles deterministically', () => {
    expect(percentile([5, 1, 4, 2, 3], 0.5)).toBe(3)
    expect(percentile([5, 1, 4, 2, 3], 0.95)).toBe(5)
  })
})
