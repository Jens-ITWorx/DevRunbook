export function assertBenchmarkDatabase(
  databaseName: string,
  acknowledgement: string | undefined,
): void {
  if (!/^[a-zA-Z0-9_]+_benchmark$/u.test(databaseName)) {
    throw new Error('Benchmark database name must end in _benchmark.')
  }
  if (acknowledgement !== 'isolated-benchmark-database') {
    throw new Error(
      'Set DEVRUNBOOK_PERFORMANCE_ACK=isolated-benchmark-database.',
    )
  }
}

export function percentile(
  samples: readonly number[],
  quantile: number,
): number {
  if (samples.length === 0) throw new Error('At least one sample is required.')
  if (quantile < 0 || quantile > 1)
    throw new Error('Quantile must be between zero and one.')
  const ordered = [...samples].sort((left, right) => left - right)
  const index = Math.ceil(quantile * ordered.length) - 1
  return ordered[Math.max(0, index)]!
}
