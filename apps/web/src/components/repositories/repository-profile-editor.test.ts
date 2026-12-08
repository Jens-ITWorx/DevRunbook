import type { RepositoryProfile } from '@devrunbook/repository-intel'
import { describe, expect, it } from 'vitest'

import {
  buildRepositorySaveRequest,
  canEnableSafeSuggestion,
  createDefaultRepositoryProfile,
  inferImportMedia,
  invalidateCommandSafety,
  manualCreateBody,
  adoptCurrentProfile,
  preserveDraftAfterConflict,
  rebaseLocalProfile,
  validationDetails,
} from './repository-profile-editor-model'

const repositoryId = '00000000-0000-4000-8000-000000000003'
const etag = `"profile:3:${'a'.repeat(64)}"`

function namedProfile(): RepositoryProfile {
  const profile = createDefaultRepositoryProfile()
  return {
    ...profile,
    metadata: { ...profile.metadata, name: 'Acme API' },
  }
}

describe('repository profile editor request model', () => {
  it('wraps a complete manual profile with its display name', () => {
    const profile = namedProfile()
    expect(JSON.parse(manualCreateBody(profile))).toEqual({
      displayName: 'Acme API',
      initialProfile: profile,
    })
    expect(buildRepositorySaveRequest({ mode: 'create', profile })).toEqual({
      url: '/api/v1/repositories',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: manualCreateBody(profile),
    })
  })

  it('sends import text byte-for-byte with the inferred media type', () => {
    const yaml = 'kind: RepositoryProfile\nmetadata:\n  name: Acme\n'
    expect(inferImportMedia('profile.yml', '', yaml)).toEqual({
      format: 'YAML',
      contentType: 'application/yaml',
    })
    const request = buildRepositorySaveRequest({
      mode: 'create',
      profile: namedProfile(),
      createMode: 'import',
      importText: yaml,
      importContentType: 'application/yaml',
    })
    expect(request.body).toBe(yaml)
    expect(request.headers['content-type']).toBe('application/yaml')
    expect(inferImportMedia('profile.yaml', '', '  {"kind":"x"}').format).toBe(
      'JSON',
    )
  })

  it('retains exact uploaded bytes instead of re-encoding file content', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d])
    const request = buildRepositorySaveRequest({
      mode: 'create',
      profile: namedProfile(),
      createMode: 'import',
      importBody: bytes.buffer,
      importContentType: 'application/json',
    })
    expect(new Uint8Array(request.body as ArrayBuffer)).toEqual(bytes)
  })

  it('PUTs the complete profile with an exact If-Match value', () => {
    const profile = namedProfile()
    const request = buildRepositorySaveRequest({
      mode: 'edit',
      repositoryId,
      profile,
      etag,
    })
    expect(request).toEqual({
      url: `/api/v1/repositories/${repositoryId}/profile`,
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'if-match': etag },
      body: JSON.stringify(profile),
    })
  })
})

describe('repository profile editor safety and recovery', () => {
  it('requires both trusted confirmation and explicit review for safe suggestion', () => {
    const command = {
      id: 'test',
      role: 'unit-test',
      command: 'pnpm test',
      workingDirectory: '.',
      platform: 'any',
      shell: 'auto',
      source: 'manual',
      confirmed: false,
      safeForAgentSuggestion: false,
    } as const
    expect(canEnableSafeSuggestion(command, true)).toBe(false)
    expect(
      canEnableSafeSuggestion({ ...command, confirmed: true }, false),
    ).toBe(false)
    expect(canEnableSafeSuggestion({ ...command, confirmed: true }, true)).toBe(
      true,
    )
    expect(
      invalidateCommandSafety({
        ...command,
        confirmed: true,
        safeForAgentSuggestion: true,
      }).safeForAgentSuggestion,
    ).toBe(false)
  })

  it('preserves the exact local object during 409 recovery', () => {
    const draft = namedProfile()
    expect(preserveDraftAfterConflict(draft)).toBe(draft)
    const current = {
      ...draft,
      metadata: { ...draft.metadata, name: 'Current' },
    }
    expect(adoptCurrentProfile(current)).toEqual({
      profile: current,
      dirty: false,
    })
    expect(rebaseLocalProfile(draft, etag)).toEqual({
      profile: draft,
      etag,
      dirty: true,
    })
  })

  it('maps exact server path, message, remediation and conflict metadata', () => {
    const details = validationDetails({
      error: {
        code: 'repository_profile_invalid',
        message: 'Invalid',
        details: [
          {
            path: '/spec/commands/0/command',
            message: 'Command text is invalid',
            remediation: 'Provide visible inert command text.',
            currentRevision: 4,
            currentEtag: `"profile:4:${'b'.repeat(64)}"`,
            recovery: 'reload-and-review',
          },
        ],
      },
    })
    expect(details[0]).toEqual({
      path: '/spec/commands/0/command',
      message: 'Command text is invalid',
      remediation: 'Provide visible inert command text.',
      currentRevision: 4,
      currentEtag: `"profile:4:${'b'.repeat(64)}"`,
      recovery: 'reload-and-review',
    })
  })
})
