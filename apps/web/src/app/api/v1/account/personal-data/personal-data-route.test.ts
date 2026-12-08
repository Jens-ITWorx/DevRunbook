import { describe, expect, it, vi } from 'vitest'

import {
  handlePersonalDataDeletion,
  handlePersonalDataExport,
  type PersonalDataRouteDependencies,
} from './personal-data-route'

const origin = 'https://runbook.example.test'

function dependencies(
  overrides: Partial<PersonalDataRouteDependencies> = {},
): PersonalDataRouteDependencies {
  return {
    publicBaseUrl: origin,
    resolveUserId: vi.fn().mockResolvedValue('user-1'),
    confirmPassword: vi.fn().mockResolvedValue(true),
    exportForUser: vi.fn().mockResolvedValue({
      schemaVersion: 'devrunbook.personal-data/v1',
      profile: { id: 'user-1', email: 'user@example.test' },
    }),
    anonymizeUser: vi.fn().mockResolvedValue(true),
    ...overrides,
  }
}

function request(method: 'POST' | 'DELETE', requestOrigin = origin) {
  return new Request(`${origin}/api/v1/account/personal-data`, {
    method,
    headers: { 'content-type': 'application/json', origin: requestOrigin },
    body: JSON.stringify({ password: 'correct horse battery staple' }),
  })
}

describe('personal data HTTP boundary', () => {
  it('requires password confirmation and exports without credential material', async () => {
    const deps = dependencies()
    const response = await handlePersonalDataExport(request('POST'), deps)
    const body = await response.text()

    expect(response.status).toBe(200)
    expect(response.headers.get('content-disposition')).toContain('attachment')
    expect(body).toContain('devrunbook.personal-data/v1')
    expect(body).not.toContain('correct horse battery staple')
    expect(body).not.toContain('passwordHash')
  })

  it('denies wrong passwords and cross-origin requests before data access', async () => {
    const wrong = dependencies({
      confirmPassword: vi.fn().mockResolvedValue(false),
    })
    expect(
      (await handlePersonalDataExport(request('POST'), wrong)).status,
    ).toBe(403)
    expect(wrong.exportForUser).not.toHaveBeenCalled()

    const crossOrigin = dependencies()
    expect(
      (
        await handlePersonalDataDeletion(
          request('DELETE', 'https://attacker.test'),
          crossOrigin,
        )
      ).status,
    ).toBe(403)
    expect(crossOrigin.resolveUserId).not.toHaveBeenCalled()
  })

  it('anonymizes the authenticated non-owner and revokes access', async () => {
    const deps = dependencies()
    const response = await handlePersonalDataDeletion(request('DELETE'), deps)
    expect(response.status).toBe(204)
    expect(deps.anonymizeUser).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
    )
  })

  it('keeps instance-owner deletion behind an explicit ownership transfer', async () => {
    const deps = dependencies({
      anonymizeUser: vi.fn().mockResolvedValue(false),
    })
    const response = await handlePersonalDataDeletion(request('DELETE'), deps)
    expect(response.status).toBe(409)
  })
})
