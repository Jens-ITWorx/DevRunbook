export type InstanceState =
  | 'uninitialized'
  | 'initializing'
  | 'ready'
  | 'maintenance'
  | 'migration_required'
  | 'recovery_required'

export interface InstanceStatus {
  state: InstanceState
  setupRequired: boolean
  schemaVersion: string
  applicationVersion?: string
  warnings: string[]
}

export interface SetupRequestBody {
  bootstrapToken: string
  instanceName: string
  publicBaseUrl: string
  owner: {
    email: string
    displayName: string
    password: string
  }
  configuration: {
    registrationMode: 'closed'
    retention: {
      artifactDays: number
      snapshotCountPerRepository: number
      auditEventDays: number
      operationalLogDays: number
    }
    integrations: {
      giteaConfigured: false
    }
    telemetry: {
      enabled: false
    }
  }
}

export class SetupFormError extends Error {}

function requiredText(formData: FormData, key: string, label: string): string {
  const value = formData.get(key)
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new SetupFormError(`${label} is required.`)
  }
  return value.trim()
}

function requiredSecret(
  formData: FormData,
  key: string,
  label: string,
): string {
  const value = formData.get(key)
  if (typeof value !== 'string' || value.length === 0) {
    throw new SetupFormError(`${label} is required.`)
  }
  return value
}

function retentionNumber(
  formData: FormData,
  key: string,
  label: string,
  minimum: number,
  maximum: number,
): number {
  const raw = requiredText(formData, key, label)
  const value = Number(raw)
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new SetupFormError(
      `${label} must be a whole number from ${minimum} to ${maximum}.`,
    )
  }
  return value
}

export function createSetupRequest(formData: FormData): SetupRequestBody {
  const password = requiredSecret(formData, 'password', 'Password')
  const passwordConfirmation = requiredSecret(
    formData,
    'passwordConfirmation',
    'Password confirmation',
  )
  if (password.length < 12 || password.length > 128) {
    throw new SetupFormError('Password must contain 12 to 128 characters.')
  }
  if (password !== passwordConfirmation) {
    throw new SetupFormError('Password confirmation does not match.')
  }

  const publicBaseUrl = requiredText(
    formData,
    'publicBaseUrl',
    'Public base URL',
  )
  let parsedUrl: URL
  try {
    parsedUrl = new URL(publicBaseUrl)
  } catch {
    throw new SetupFormError('Public base URL must be a valid URL.')
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new SetupFormError('Public base URL must use HTTP or HTTPS.')
  }

  if (formData.get('catalogAcknowledged') !== 'yes') {
    throw new SetupFormError('Confirm the built-in catalog verification step.')
  }
  if (formData.get('backupAcknowledged') !== 'yes') {
    throw new SetupFormError('Confirm the backup responsibility warning.')
  }

  const bootstrapToken = formData.get('bootstrapToken')
  return {
    bootstrapToken: typeof bootstrapToken === 'string' ? bootstrapToken : '',
    instanceName: requiredText(formData, 'instanceName', 'Instance name'),
    publicBaseUrl: parsedUrl.toString().replace(/\/$/u, ''),
    owner: {
      email: requiredText(formData, 'email', 'Owner email').toLowerCase(),
      displayName: requiredText(formData, 'displayName', 'Display name'),
      password,
    },
    configuration: {
      registrationMode: 'closed',
      retention: {
        artifactDays: retentionNumber(
          formData,
          'artifactDays',
          'Artifact retention',
          1,
          3650,
        ),
        snapshotCountPerRepository: retentionNumber(
          formData,
          'snapshotCountPerRepository',
          'Repository snapshot retention',
          1,
          1000,
        ),
        auditEventDays: retentionNumber(
          formData,
          'auditEventDays',
          'Audit event retention',
          30,
          3650,
        ),
        operationalLogDays: retentionNumber(
          formData,
          'operationalLogDays',
          'Operational log retention',
          1,
          365,
        ),
      },
      integrations: { giteaConfigured: false },
      telemetry: { enabled: false },
    },
  }
}

function isInstanceStatus(value: unknown): value is InstanceStatus {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<InstanceStatus>
  return (
    [
      'uninitialized',
      'initializing',
      'ready',
      'maintenance',
      'migration_required',
      'recovery_required',
    ].includes(candidate.state ?? '') &&
    typeof candidate.setupRequired === 'boolean' &&
    typeof candidate.schemaVersion === 'string' &&
    Array.isArray(candidate.warnings) &&
    candidate.warnings.every((warning) => typeof warning === 'string')
  )
}

export async function readInstanceStatus(
  signal?: AbortSignal,
): Promise<InstanceStatus> {
  const response = await fetch('/api/v1/instance/status', {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    ...(signal ? { signal } : {}),
  })
  const body: unknown = await response.json().catch(() => undefined)
  if (!isInstanceStatus(body)) {
    throw new Error('The instance returned an unreadable system state.')
  }
  return body
}

const safeSetupErrors: Record<string, string> = {
  bootstrap_denied:
    'Bootstrap authorization failed. Check the operator token and try again.',
  catalog_import_incomplete:
    'The built-in catalog could not be verified. Setup made no partial changes.',
  playbook_identity_conflict:
    'The built-in catalog conflicts with existing playbook identity data.',
  playbook_version_conflict:
    'The built-in catalog conflicts with existing playbook version data.',
  setup_already_complete: 'This instance has already completed setup.',
  setup_in_progress:
    'Another operator is completing setup. Wait briefly, then refresh system state.',
  validation_failed: 'Review the setup fields and correct invalid values.',
}

export async function postSetupRequest(
  request: SetupRequestBody,
): Promise<InstanceStatus> {
  const response = await fetch('/api/v1/instance/setup', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  })
  const body: unknown = await response.json().catch(() => undefined)
  if (response.ok && isInstanceStatus(body)) return body

  let code: string | undefined
  if (body && typeof body === 'object' && 'error' in body) {
    const error = body.error
    if (error && typeof error === 'object' && 'code' in error) {
      code = typeof error.code === 'string' ? error.code : undefined
    }
  }
  throw new Error(
    (code && safeSetupErrors[code]) ||
      'Setup could not be completed. No success has been recorded; retry after checking system state.',
  )
}
