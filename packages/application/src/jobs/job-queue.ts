import { DomainError } from '@devrunbook/domain'

export type JobJsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JobJsonValue[]
  | { readonly [key: string]: JobJsonValue }

export type JobState =
  'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

export interface JobRecord {
  readonly id: string
  readonly workspaceId: string | null
  readonly type: string
  readonly state: JobState
  readonly idempotencyKey: string
  readonly payload: JobJsonValue
  readonly progress: JobJsonValue
  readonly attemptCount: number
  readonly maxAttempts: number
  readonly leaseOwner: string | null
  readonly leaseExpiresAt: Date | null
  readonly availableAt: Date
  readonly startedAt: Date | null
  readonly finishedAt: Date | null
  readonly errorCode: string | null
  readonly errorDetailRedacted: string | null
  readonly createdAt: Date
  readonly updatedAt: Date
}

export interface EnqueueJobRequest {
  readonly workspaceId: string | null
  readonly type: string
  readonly idempotencyKey: string
  readonly payload: JobJsonValue
  readonly maxAttempts?: number
  readonly availableAt?: Date
}

export interface ClaimJobRequest {
  readonly leaseOwner: string
  readonly leaseDurationMs: number
  readonly workspaceId?: string
}

export interface JobFailure {
  readonly code: string
  readonly detailRedacted: string
}

export interface JobStore {
  enqueue(
    request: EnqueueJobRequest,
  ): Promise<{ job: JobRecord; created: boolean }>
  claim(request: ClaimJobRequest): Promise<JobRecord | null>
  heartbeat(
    jobId: string,
    leaseOwner: string,
    leaseDurationMs: number,
  ): Promise<boolean>
  succeed(
    jobId: string,
    leaseOwner: string,
    progress: JobJsonValue,
  ): Promise<boolean>
  retry(
    jobId: string,
    leaseOwner: string,
    failure: JobFailure,
    availableAt: Date,
  ): Promise<boolean>
  fail(jobId: string, leaseOwner: string, failure: JobFailure): Promise<boolean>
  findForWorkspace(
    workspaceId: string,
    jobId: string,
  ): Promise<JobRecord | null>
}

export interface JobHandlerContext {
  readonly signal: AbortSignal
  heartbeat(): Promise<boolean>
}

export type JobHandler = (
  job: JobRecord,
  context: JobHandlerContext,
) => Promise<JobJsonValue>

export type JobHandlers = Readonly<Record<string, JobHandler>>

export class TransientJobError extends Error {
  constructor(
    readonly code: string,
    readonly detailRedacted: string,
  ) {
    super(detailRedacted)
    this.name = 'TransientJobError'
  }
}

export class PermanentJobError extends Error {
  constructor(
    readonly code: string,
    readonly detailRedacted: string,
  ) {
    super(detailRedacted)
    this.name = 'PermanentJobError'
  }
}

export interface ProcessNextJobDependencies {
  readonly store: JobStore
  readonly handlers: JobHandlers
  readonly workerId: string
  readonly nextLeaseId: () => string
  readonly leaseDurationMs: number
  readonly now?: () => Date
  readonly random?: () => number
  readonly retryBaseMs?: number
  readonly retryMaximumMs?: number
  readonly workspaceId?: string
}

export type ProcessJobResult =
  | { readonly outcome: 'idle' }
  | {
      readonly outcome: 'succeeded' | 'retried' | 'failed' | 'lease-lost'
      readonly jobId: string
      readonly jobType: string
      readonly errorCode?: string
    }

const UNKNOWN_FAILURE: JobFailure = {
  code: 'job_handler_failed',
  detailRedacted: 'The job failed unexpectedly; inspect redacted server logs',
}

function assertToken(value: string, field: string, maximum: number): void {
  if (value.length === 0 || value.length > maximum || value.trim() !== value) {
    throw new DomainError(
      `job_${field}_invalid`,
      `${field} must contain 1 to ${maximum} characters without surrounding whitespace`,
    )
  }
}

export async function enqueueJob(
  store: JobStore,
  request: EnqueueJobRequest,
): Promise<{ job: JobRecord; created: boolean }> {
  assertToken(request.type, 'type', 128)
  assertToken(request.idempotencyKey, 'idempotency_key', 255)
  const maximumAttempts = request.maxAttempts ?? 3
  if (
    !Number.isInteger(maximumAttempts) ||
    maximumAttempts < 1 ||
    maximumAttempts > 20
  ) {
    throw new DomainError(
      'job_max_attempts_invalid',
      'maxAttempts must be an integer from 1 through 20',
    )
  }
  return store.enqueue({ ...request, maxAttempts: maximumAttempts })
}

function retryAt(
  attemptCount: number,
  now: Date,
  random: number,
  baseMs: number,
  maximumMs: number,
): Date {
  const exponential = Math.min(
    maximumMs,
    baseMs * 2 ** Math.max(0, attemptCount - 1),
  )
  const boundedRandom = Math.max(0, Math.min(1, random))
  const jittered = Math.round(exponential * (0.75 + boundedRandom * 0.5))
  return new Date(now.getTime() + Math.min(maximumMs, jittered))
}

function classifiedFailure(error: unknown): {
  failure: JobFailure
  transient: boolean
} {
  if (error instanceof TransientJobError) {
    return {
      failure: { code: error.code, detailRedacted: error.detailRedacted },
      transient: true,
    }
  }
  if (error instanceof PermanentJobError) {
    return {
      failure: { code: error.code, detailRedacted: error.detailRedacted },
      transient: false,
    }
  }
  return { failure: UNKNOWN_FAILURE, transient: false }
}

export async function processNextJob(
  dependencies: ProcessNextJobDependencies,
): Promise<ProcessJobResult> {
  if (dependencies.leaseDurationMs < 1_000) {
    throw new DomainError(
      'job_lease_duration_invalid',
      'Job lease duration must be at least one second',
    )
  }
  const leaseOwner = `${dependencies.workerId}:${dependencies.nextLeaseId()}`
  const job = await dependencies.store.claim({
    leaseOwner,
    leaseDurationMs: dependencies.leaseDurationMs,
    ...(dependencies.workspaceId === undefined
      ? {}
      : { workspaceId: dependencies.workspaceId }),
  })
  if (!job) return { outcome: 'idle' }

  const handler = dependencies.handlers[job.type]
  if (!handler) {
    const failure = {
      code: 'job_type_unsupported',
      detailRedacted: 'No safe handler is registered for this job type',
    }
    const changed = await dependencies.store.fail(job.id, leaseOwner, failure)
    return {
      outcome: changed ? 'failed' : 'lease-lost',
      jobId: job.id,
      jobType: job.type,
      errorCode: failure.code,
    }
  }

  const abortController = new AbortController()
  let heartbeatPending = false
  let leaseLost = false
  const heartbeat = async () => {
    if (leaseLost) return false
    try {
      const retained = await dependencies.store.heartbeat(
        job.id,
        leaseOwner,
        dependencies.leaseDurationMs,
      )
      if (!retained) {
        leaseLost = true
        abortController.abort()
      }
      return retained
    } catch {
      leaseLost = true
      abortController.abort()
      return false
    }
  }
  const heartbeatTimer = setInterval(
    () => {
      if (heartbeatPending || leaseLost) return
      heartbeatPending = true
      void heartbeat().finally(() => {
        heartbeatPending = false
      })
    },
    Math.max(250, Math.floor(dependencies.leaseDurationMs / 3)),
  )
  heartbeatTimer.unref()

  try {
    const progress = await handler(job, {
      signal: abortController.signal,
      heartbeat,
    })
    if (leaseLost) {
      return { outcome: 'lease-lost', jobId: job.id, jobType: job.type }
    }
    const changed = await dependencies.store.succeed(
      job.id,
      leaseOwner,
      progress,
    )
    return {
      outcome: changed ? 'succeeded' : 'lease-lost',
      jobId: job.id,
      jobType: job.type,
    }
  } catch (error) {
    const { failure, transient } = classifiedFailure(error)
    if (leaseLost) {
      return { outcome: 'lease-lost', jobId: job.id, jobType: job.type }
    }
    if (transient && job.attemptCount < job.maxAttempts) {
      const availableAt = retryAt(
        job.attemptCount,
        (dependencies.now ?? (() => new Date()))(),
        (dependencies.random ?? Math.random)(),
        dependencies.retryBaseMs ?? 1_000,
        dependencies.retryMaximumMs ?? 60_000,
      )
      const changed = await dependencies.store.retry(
        job.id,
        leaseOwner,
        failure,
        availableAt,
      )
      return {
        outcome: changed ? 'retried' : 'lease-lost',
        jobId: job.id,
        jobType: job.type,
        errorCode: failure.code,
      }
    }
    const exhaustedFailure =
      transient && job.attemptCount >= job.maxAttempts
        ? {
            code: 'job_retry_exhausted',
            detailRedacted: `Retry limit reached after ${job.attemptCount} attempts (${failure.code})`,
          }
        : failure
    const changed = await dependencies.store.fail(
      job.id,
      leaseOwner,
      exhaustedFailure,
    )
    return {
      outcome: changed ? 'failed' : 'lease-lost',
      jobId: job.id,
      jobType: job.type,
      errorCode: exhaustedFailure.code,
    }
  } finally {
    clearInterval(heartbeatTimer)
  }
}
