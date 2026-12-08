import type { Metadata } from 'next'
import { cookies, headers } from 'next/headers'
import { connection } from 'next/server'
import type { ReactNode } from 'react'

import { isThemePreference } from '../components/theme/theme-model'
import { detectLocale } from '../components/presentation/presentation-model'
import './globals.css'

export const metadata: Metadata = {
  title: {
    default: 'DevRunbook',
    template: '%s · DevRunbook',
  },
  description:
    'Turn development intent and repository context into deterministic, verifiable Codex tasks.',
}

export default async function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  await connection()
  const cookieStore = await cookies()
  const themeCookie = cookieStore.get('devrunbook_theme')?.value
  const theme = isThemePreference(themeCookie) ? themeCookie : 'system'
  const locale = detectLocale(
    cookieStore.get('devrunbook_locale')?.value,
    (await headers()).get('accept-language'),
  )
  return (
    <html lang={locale} data-theme={theme} suppressHydrationWarning>
      <body>{children}</body>
    </html>
  )
}
