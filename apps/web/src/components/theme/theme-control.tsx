'use client'

import { Monitor, Moon, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'

import {
  isThemePreference,
  resolveTheme,
  type ThemePreference,
} from './theme-model'
import type { SupportedLocale } from '../presentation/presentation-model'

const storageKey = 'devrunbook.theme'
const cookieName = 'devrunbook_theme'

function applyPreference(preference: ThemePreference) {
  const root = document.documentElement
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  root.dataset.theme = preference
  root.style.colorScheme = resolveTheme(preference, media.matches)
}

function persistPreference(preference: ThemePreference) {
  try {
    window.localStorage.setItem(storageKey, preference)
  } catch {
    // The cookie still preserves the preference when storage is unavailable.
  }
  const secure = window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `${cookieName}=${preference}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
}

export interface ThemeControlProps {
  readonly initialPreference?: ThemePreference
  readonly className?: string
  readonly onPreferenceChange?: (preference: ThemePreference) => void
  readonly locale?: SupportedLocale
}

export function ThemeControl({
  initialPreference = 'system',
  className,
  onPreferenceChange,
  locale = 'en',
}: ThemeControlProps) {
  const [preference, setPreference] =
    useState<ThemePreference>(initialPreference)

  useEffect(() => {
    let stored: string | null = null
    try {
      stored = window.localStorage.getItem(storageKey)
    } catch {
      // The server-provided cookie preference remains authoritative.
    }
    const next = isThemePreference(stored) ? stored : initialPreference
    setPreference(next)
    applyPreference(next)
  }, [initialPreference])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const updateSystemTheme = () => applyPreference(preference)
    media.addEventListener('change', updateSystemTheme)
    return () => media.removeEventListener('change', updateSystemTheme)
  }, [preference])

  function select(next: ThemePreference) {
    setPreference(next)
    applyPreference(next)
    persistPreference(next)
    onPreferenceChange?.(next)
  }

  const nl = locale === 'nl'
  const choices = [
    {
      value: 'system' as const,
      label: nl ? 'Systeemthema gebruiken' : 'Use system theme',
      icon: Monitor,
    },
    {
      value: 'light' as const,
      label: nl ? 'Licht thema gebruiken' : 'Use light theme',
      icon: Sun,
    },
    {
      value: 'dark' as const,
      label: nl ? 'Donker thema gebruiken' : 'Use dark theme',
      icon: Moon,
    },
  ]

  return (
    <div
      className={['drb-theme-control', className].filter(Boolean).join(' ')}
      role="group"
      aria-label={nl ? 'Kleurthema' : 'Color theme'}
    >
      {choices.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          className="drb-theme-control__option"
          aria-label={label}
          aria-pressed={preference === value}
          title={label}
          onClick={() => select(value)}
        >
          <Icon aria-hidden="true" size={16} />
        </button>
      ))}
    </div>
  )
}
