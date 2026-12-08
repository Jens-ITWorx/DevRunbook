export interface PasswordResetRequest {
  token: string
  password: string
  passwordConfirmation: string
}

export class PasswordResetFormError extends Error {}

export const genericPasswordResetFailure =
  'This reset link is invalid, expired, or already used. Request a new link from the instance operator.'

const tokenPattern = /^[A-Za-z0-9_-]{32,512}$/u

export function tokenFromFragment(fragment: string): string | null {
  const token = new URLSearchParams(fragment.replace(/^#/u, '')).get('token')
  return token && tokenPattern.test(token) ? token : null
}

export function createPasswordResetRequest(
  token: string | null,
  formData: FormData,
): PasswordResetRequest {
  const password = formData.get('password')
  const passwordConfirmation = formData.get('passwordConfirmation')
  if (!token || !tokenPattern.test(token)) {
    throw new PasswordResetFormError(genericPasswordResetFailure)
  }
  if (typeof password !== 'string' || password.length < 12) {
    throw new PasswordResetFormError(
      'Choose a password containing at least 12 characters.',
    )
  }
  if (password.length > 128) {
    throw new PasswordResetFormError(
      'The new password cannot exceed 128 characters.',
    )
  }
  if (passwordConfirmation !== password) {
    throw new PasswordResetFormError(
      'The password confirmation does not match.',
    )
  }
  return { token, password, passwordConfirmation }
}

export async function postPasswordReset(
  request: PasswordResetRequest,
): Promise<void> {
  let response: Response
  try {
    response = await fetch('/api/v1/auth/password-reset', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
  } catch {
    throw new Error(genericPasswordResetFailure)
  }
  if (!response.ok) throw new Error(genericPasswordResetFailure)
}
