import type { Metadata } from 'next'
import { resolvePublicLocale } from '../../server/public-locale'
import { SetupExperience } from './setup-experience'

export async function generateMetadata(): Promise<Metadata> {
  const locale = await resolvePublicLocale()
  return locale === 'nl'
    ? {
        title: 'DevRunbook instellen',
        description:
          'Maak de eerste lokale eigenaar en controleer deze server.',
      }
    : {
        title: 'Set up DevRunbook',
        description:
          'Create the first local owner and verify this DevRunbook instance.',
      }
}

export default async function SetupPage() {
  return <SetupExperience locale={await resolvePublicLocale()} />
}
