import { cookies, headers } from 'next/headers'

import {
  detectLocale,
  type SupportedLocale,
} from '../components/presentation/presentation-model'

export async function resolvePublicLocale(): Promise<SupportedLocale> {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()])
  return detectLocale(
    cookieStore.get('devrunbook_locale')?.value,
    headerStore.get('accept-language'),
  )
}
