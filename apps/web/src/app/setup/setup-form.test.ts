import { describe, expect, it } from 'vitest'
import { createSetupRequest, SetupFormError } from './setup-form'

function validFormData(): FormData {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    bootstrapToken: 'operator-only-token',
    instanceName: 'Engineering Runbooks',
    publicBaseUrl: 'https://runbooks.example.test/',
    displayName: 'Instance Owner',
    email: 'OWNER@EXAMPLE.TEST',
    password: 'correct horse battery staple',
    passwordConfirmation: 'correct horse battery staple',
    artifactDays: '90',
    snapshotCountPerRepository: '20',
    auditEventDays: '180',
    operationalLogDays: '30',
    catalogAcknowledged: 'yes',
    backupAcknowledged: 'yes',
  })) {
    data.set(key, value)
  }
  return data
}

describe('createSetupRequest', () => {
  it('creates the strict API shape with conservative configuration defaults', () => {
    const request = createSetupRequest(validFormData())

    expect(request).toMatchObject({
      instanceName: 'Engineering Runbooks',
      publicBaseUrl: 'https://runbooks.example.test',
      owner: { email: 'owner@example.test', displayName: 'Instance Owner' },
      configuration: {
        registrationMode: 'closed',
        retention: {
          artifactDays: 90,
          snapshotCountPerRepository: 20,
          auditEventDays: 180,
          operationalLogDays: 30,
        },
        integrations: { giteaConfigured: false },
        telemetry: { enabled: false },
      },
    })
    expect(JSON.stringify(request.configuration)).not.toMatch(
      /password|token|secret/iu,
    )
  })

  it('rejects password mismatch without including secret values in the error', () => {
    const data = validFormData()
    data.set('passwordConfirmation', 'a different private password')

    expect(() => createSetupRequest(data)).toThrow(SetupFormError)
    expect(() => createSetupRequest(data)).toThrow(
      'Password confirmation does not match.',
    )
  })

  it('enforces retention limits and operator acknowledgements', () => {
    const badRetention = validFormData()
    badRetention.set('artifactDays', '0')
    expect(() => createSetupRequest(badRetention)).toThrow(
      'Artifact retention must be a whole number from 1 to 3650.',
    )

    const noBackup = validFormData()
    noBackup.delete('backupAcknowledged')
    expect(() => createSetupRequest(noBackup)).toThrow(
      'Confirm the backup responsibility warning.',
    )
  })
})
