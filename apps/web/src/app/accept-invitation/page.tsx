import type { Metadata } from 'next'

import { resolvePublicLocale } from '../../server/public-locale'
import { AcceptInvitationExperience } from './accept-invitation-experience'

export async function generateMetadata(): Promise<Metadata> {
  const locale = await resolvePublicLocale()
  return locale === 'nl'
    ? {
        title: 'Uitnodiging aanvaarden · DevRunbook',
        description: 'Maak een lokaal account met een eenmalige uitnodiging.',
      }
    : {
        title: 'Accept your DevRunbook invitation',
        description: 'Create a local account from a single-use invitation.',
      }
}

export default async function AcceptInvitationPage() {
  return <AcceptInvitationExperience locale={await resolvePublicLocale()} />
}
