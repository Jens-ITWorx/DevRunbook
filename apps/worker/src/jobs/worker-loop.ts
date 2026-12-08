import {
  processNextJob,
  type JobHandlers,
  type JobStore,
  type ProcessJobResult,
} from '@devrunbook/application'

export interface WorkerLoopOptions {
  readonly store: JobStore
  readonly handlers: JobHandlers
  readonly workerId: string
  readonly nextLeaseId: () => string
  readonly leaseDurationMs: number
  readonly pollIntervalMs: number
  readonly signal: AbortSignal
  readonly onResult?: (result: ProcessJobResult) => void
  readonly onPollError?: (error: unknown) => void
  readonly schedule?: () => Promise<void>
  readonly scheduleIntervalMs?: number
  readonly onScheduleError?: (error: unknown) => void
  readonly now?: () => number
}

function wait(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(done, milliseconds)
    timer.unref()
    signal.addEventListener('abort', done, { once: true })

    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
  })
}

/** Sequential polling prevents one worker process from over-claiming jobs. */
export async function runWorkerLoop(options: WorkerLoopOptions): Promise<void> {
  const now = options.now ?? Date.now
  let nextScheduleAt = 0
  while (!options.signal.aborted) {
    if (options.schedule && now() >= nextScheduleAt) {
      nextScheduleAt = now() + (options.scheduleIntervalMs ?? 300_000)
      try {
        await options.schedule()
      } catch (error) {
        options.onScheduleError?.(error)
      }
    }
    try {
      const result = await processNextJob({
        store: options.store,
        handlers: options.handlers,
        workerId: options.workerId,
        nextLeaseId: options.nextLeaseId,
        leaseDurationMs: options.leaseDurationMs,
      })
      options.onResult?.(result)
      if (result.outcome === 'idle') {
        await wait(options.pollIntervalMs, options.signal)
      }
    } catch (error) {
      options.onPollError?.(error)
      await wait(options.pollIntervalMs, options.signal)
    }
  }
}
