export interface SignInRequest {
  email: string
  password: string
}

export class LoginFormError extends Error {}

export const genericSignInFailure =
  'Sign-in could not be completed. Check your credentials or try again later.'

export function safeReturnTarget(
  candidate: string | null | undefined,
  origin: string,
): string {
  if (!candidate || !candidate.startsWith('/') || candidate.startsWith('//')) {
    return '/start'
  }
  const hasControlCharacter = [...candidate].some((character) => {
    const code = character.charCodeAt(0)
    return code < 0x20 || code === 0x7f
  })
  if (/[%]2f|[%]5c|\\/iu.test(candidate) || hasControlCharacter) return '/start'
  try {
    const target = new URL(candidate, origin)
    if (target.origin !== new URL(origin).origin) return '/'
    const result = `${target.pathname}${target.search}${target.hash}`
    if (target.pathname === '/login' || target.pathname.startsWith('/login/')) {
      return '/start'
    }
    return result
  } catch {
    return '/start'
  }
}

export function returnTargetFromSearch(search: string, origin: string): string {
  const parameters = new URLSearchParams(search)
  const candidate =
    parameters.get('returnTo') ??
    parameters.get('callbackURL') ??
    parameters.get('callbackUrl')
  return safeReturnTarget(candidate, origin)
}

export function createSignInRequest(formData: FormData): SignInRequest {
  const email = formData.get('email')
  const password = formData.get('password')
  if (typeof email !== 'string' || email.trim().length === 0) {
    throw new LoginFormError('Enter the local account email address.')
  }
  if (typeof password !== 'string' || password.length === 0) {
    throw new LoginFormError('Enter the local account password.')
  }
  return { email: email.trim().toLowerCase(), password }
}

export async function postSignIn(request: SignInRequest): Promise<void> {
  let response: Response
  try {
    response = await fetch('/api/auth/sign-in/email', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
  } catch {
    throw new Error(genericSignInFailure)
  }
  if (!response.ok) throw new Error(genericSignInFailure)
}
