export const presentationModes = ['simple', 'expert'] as const
export const supportedLocales = ['en', 'nl'] as const

export type PresentationMode = (typeof presentationModes)[number]
export type SupportedLocale = (typeof supportedLocales)[number]

export function isPresentationMode(value: unknown): value is PresentationMode {
  return presentationModes.includes(value as PresentationMode)
}

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return supportedLocales.includes(value as SupportedLocale)
}

export function detectLocale(
  cookieValue: unknown,
  acceptLanguage: string | null,
): SupportedLocale {
  if (isSupportedLocale(cookieValue)) return cookieValue
  return acceptLanguage
    ?.toLowerCase()
    .split(',')
    .some((item) => item.trim().startsWith('nl'))
    ? 'nl'
    : 'en'
}
