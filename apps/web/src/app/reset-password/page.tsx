import type { Metadata } from 'next'

import { resolvePublicLocale } from '../../server/public-locale'
import { ResetPasswordExperience } from './reset-password-experience'

export async function generateMetadata(): Promise<Metadata> {
  const locale = await resolvePublicLocale()
  return locale === 'nl'
    ? {
        title: 'Wachtwoord herstellen · DevRunbook',
        description:
          'Stel een nieuw lokaal wachtwoord in met een eenmalige link.',
      }
    : {
        title: 'Reset your DevRunbook password',
        description:
          'Use a single-use operator-issued link to reset a local password.',
      }
}

export default async function ResetPasswordPage() {
  return <ResetPasswordExperience locale={await resolvePublicLocale()} />
}
