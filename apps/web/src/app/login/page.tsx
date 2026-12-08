import type { Metadata } from 'next'
import { resolvePublicLocale } from '../../server/public-locale'
import { LoginExperience } from './login-experience'

export async function generateMetadata(): Promise<Metadata> {
  const locale = await resolvePublicLocale()
  return locale === 'nl'
    ? {
        title: 'Aanmelden bij DevRunbook',
        description: 'Meld je aan met een lokaal account van deze server.',
      }
    : {
        title: 'Sign in to DevRunbook',
        description:
          'Sign in with a local account on this self-hosted instance.',
      }
}

export default async function LoginPage() {
  return <LoginExperience locale={await resolvePublicLocale()} />
}
