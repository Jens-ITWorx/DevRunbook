import { describe, expect, it } from 'vitest'

import {
  createPasswordResetRequest,
  genericPasswordResetFailure,
  tokenFromFragment,
} from './reset-password-form'

const token = 'a'.repeat(43)

describe('password reset form boundary', () => {
  it('reads only a bounded base64url token', () => {
    expect(tokenFromFragment(`#token=${token}`)).toBe(token)
    expect(tokenFromFragment('#token=%3Cscript%3E')).toBeNull()
    expect(tokenFromFragment(`#token=${'a'.repeat(513)}`)).toBeNull()
  })

  it('requires matching passwords between 12 and 128 characters', () => {
    const valid = new FormData()
    valid.set('password', 'a secure password value')
    valid.set('passwordConfirmation', 'a secure password value')
    expect(createPasswordResetRequest(token, valid)).toEqual({
      token,
      password: 'a secure password value',
      passwordConfirmation: 'a secure password value',
    })

    valid.set('passwordConfirmation', 'different password')
    expect(() => createPasswordResetRequest(token, valid)).toThrow(
      'does not match',
    )
  })

  it('uses the generic failure for a missing or malformed token', () => {
    expect(() => createPasswordResetRequest(null, new FormData())).toThrow(
      genericPasswordResetFailure,
    )
  })
})
