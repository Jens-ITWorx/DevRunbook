import type { RepositoryProfile } from '@devrunbook/repository-intel'

export type RepositoryEditorMode = 'create' | 'edit'
export type RepositoryCreateMode = 'manual' | 'import'

export interface RepositoryValidationDetail {
  readonly path: string
  readonly message: string
  readonly remediation?: string
  readonly currentEtag?: string
  readonly currentRevision?: number
  readonly recovery?: string
}

export interface RepositoryApiErrorBody {
  readonly error?: {
    readonly code?: string
    readonly message?: string
    readonly details?: readonly RepositoryValidationDetail[]
  }
}

export function createDefaultRepositoryProfile(): RepositoryProfile {
  return {
    apiVersion: 'devrunbook.io/v1alpha1',
    kind: 'RepositoryProfile',
    metadata: {
      name: '',
      revision: 1,
      source: 'manual',
      capturedAt: new Date().toISOString(),
    },
    spec: {
      repositoryType: 'single-app',
      defaultBranch: 'main',
      stack: {
        languages: [],
        frameworks: [],
        packageManagers: [],
        databases: [],
        deploymentTypes: [],
        testFrameworks: [],
        services: [],
        runtimes: [],
        queues: [],
        ciSystems: [],
      },
      commands: [],
      paths: {
        applicationRoots: [],
        testRoots: [],
        documentationRoots: [],
        generated: [],
        protected: [],
        excluded: [],
        packageRoots: [],
        serviceRoots: [],
        dataRuntime: [],
        ignored: [],
      },
      policies: {
        preserveBackwardCompatibility: true,
        newDependencies: 'justify',
        gitWrite: 'none',
        migrations: 'plan-only',
        documentationRequired: true,
        networkAccess: 'forbidden',
        productionDataAccess: 'forbidden',
        requiredValidationRoles: [],
      },
    },
  }
}

export function inferImportMedia(name: string, type: string, text: string) {
  const json =
    type === 'application/json' ||
    name.toLowerCase().endsWith('.json') ||
    /^[\s\uFEFF]*[{[]/u.test(text)
  return {
    format: json ? ('JSON' as const) : ('YAML' as const),
    contentType: json ? 'application/json' : 'application/yaml',
  }
}

export function manualCreateBody(profile: RepositoryProfile): string {
  return JSON.stringify({
    displayName: profile.metadata.name,
    initialProfile: profile,
  })
}

export function validationDetails(
  body: RepositoryApiErrorBody,
): readonly RepositoryValidationDetail[] {
  if (body.error?.details?.length) return body.error.details
  return [
    {
      path: '/',
      message:
        body.error?.message ?? 'The repository profile could not be saved.',
    },
  ]
}

export function canEnableSafeSuggestion(
  command: RepositoryProfile['spec']['commands'][number],
  explicitlyReviewed: boolean,
): boolean {
  return command.confirmed && explicitlyReviewed
}

export function invalidateCommandSafety(
  command: RepositoryProfile['spec']['commands'][number],
) {
  return { ...command, safeForAgentSuggestion: false }
}

export function preserveDraftAfterConflict<T>(draft: T): T {
  return draft
}

export function buildRepositorySaveRequest(input: {
  readonly mode: RepositoryEditorMode
  readonly repositoryId?: string
  readonly profile: RepositoryProfile
  readonly etag?: string
  readonly createMode?: RepositoryCreateMode
  readonly importText?: string
  readonly importBody?: string | ArrayBuffer
  readonly importContentType?: string
}) {
  const importing = input.mode === 'create' && input.createMode === 'import'
  return {
    url:
      input.mode === 'create'
        ? '/api/v1/repositories'
        : `/api/v1/repositories/${input.repositoryId}/profile`,
    method: input.mode === 'create' ? ('POST' as const) : ('PUT' as const),
    headers: {
      'content-type': importing
        ? (input.importContentType ?? 'application/yaml')
        : 'application/json',
      ...(input.mode === 'edit' && input.etag
        ? { 'if-match': input.etag }
        : {}),
    },
    body: importing
      ? (input.importBody ?? input.importText ?? '')
      : input.mode === 'create'
        ? manualCreateBody(input.profile)
        : JSON.stringify(input.profile),
  }
}

export function adoptCurrentProfile(current: RepositoryProfile) {
  return { profile: current, dirty: false as const }
}

export function rebaseLocalProfile(
  local: RepositoryProfile,
  currentEtag: string,
) {
  return { profile: local, etag: currentEtag, dirty: true as const }
}
