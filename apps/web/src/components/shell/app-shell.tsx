'use client'

import { Menu, ShieldCheck, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import type { CommandPaletteItem } from '../command-palette/command-palette'
import { CommandPalette } from '../command-palette/command-palette'
import type { SupportedLocale } from '../presentation/presentation-model'
import { ThemeControl } from '../theme/theme-control'
import type { ThemePreference } from '../theme/theme-model'
import { ActorMenu } from './actor-menu'
import { AppNavigation } from './app-navigation'
import type {
  ActorPresentation,
  AppNavigationItem,
  WorkspaceOption,
} from './shell-types'
import { WorkspaceSwitcher } from './workspace-switcher'

export interface AppShellProps {
  readonly children: ReactNode
  readonly navigation: readonly AppNavigationItem[]
  readonly activeNavigationId?: string
  readonly workspaces: readonly WorkspaceOption[]
  readonly activeWorkspaceId: string
  readonly actor: ActorPresentation
  readonly commands: readonly CommandPaletteItem[]
  readonly initialTheme?: ThemePreference
  readonly locale?: SupportedLocale
  readonly problemIndicator?: ReactNode
  readonly onWorkspaceChange?: (workspaceId: string) => void
}

export function AppShell({
  children,
  navigation,
  activeNavigationId,
  workspaces,
  activeWorkspaceId,
  actor,
  commands,
  initialTheme = 'system',
  locale = 'en',
  problemIndicator,
  onWorkspaceChange,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const nl = locale === 'nl'
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!mobileOpen) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    drawerRef.current?.querySelector<HTMLElement>('a, button, select')?.focus()
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileOpen(false)
        menuButtonRef.current?.focus()
        return
      }
      if (event.key !== 'Tab' || !drawerRef.current) return
      const focusable = [
        ...drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ]
      const first = focusable[0]
      const last = focusable.at(-1)
      if (!first || !last) {
        event.preventDefault()
        return
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [mobileOpen])

  function closeMobileNavigation() {
    setMobileOpen(false)
    menuButtonRef.current?.focus()
  }

  function changeWorkspace(workspaceId: string) {
    if (onWorkspaceChange) {
      onWorkspaceChange(workspaceId)
      return
    }
    const secure = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `devrunbook_workspace_id=${workspaceId}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
    window.location.reload()
  }

  return (
    <div className="drb-app-shell">
      <a className="drb-skip-link" href="#main-content">
        {nl ? 'Naar hoofdinhoud' : 'Skip to main content'}
      </a>

      <header className="drb-app-shell__header">
        <a
          className="drb-app-shell__brand"
          href="/"
          aria-label={nl ? 'DevRunbook startpagina' : 'DevRunbook home'}
        >
          <ShieldCheck aria-hidden="true" size={20} />
          <span>
            <strong>DevRunbook</strong>
            <small>{nl ? 'Werkruimte' : 'Workspace'}</small>
          </span>
        </a>
        <WorkspaceSwitcher
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          locale={locale}
          onWorkspaceChange={changeWorkspace}
        />
        <div className="drb-app-shell__tools">
          <CommandPalette commands={commands} locale={locale} />
          {problemIndicator}
          <ThemeControl initialPreference={initialTheme} locale={locale} />
          <ActorMenu
            actor={actor}
            profileHref="/account"
            securityHref="/account/security"
            locale={locale}
          />
          <button
            ref={menuButtonRef}
            type="button"
            className="drb-app-shell__mobile-toggle"
            aria-label={
              mobileOpen
                ? nl
                  ? 'Navigatie sluiten'
                  : 'Close navigation'
                : nl
                  ? 'Navigatie openen'
                  : 'Open navigation'
            }
            aria-expanded={mobileOpen}
            aria-controls="mobile-navigation"
            onClick={() => setMobileOpen((open) => !open)}
          >
            {mobileOpen ? (
              <X aria-hidden="true" size={20} />
            ) : (
              <Menu aria-hidden="true" size={20} />
            )}
          </button>
        </div>
      </header>

      <aside className="drb-app-shell__sidebar">
        <AppNavigation
          items={navigation}
          {...(activeNavigationId ? { activeItemId: activeNavigationId } : {})}
          label={nl ? 'Hoofdnavigatie' : 'Primary navigation'}
        />
      </aside>

      {mobileOpen ? (
        <div className="drb-app-shell__mobile-layer">
          <button
            type="button"
            className="drb-app-shell__scrim"
            aria-label={nl ? 'Navigatie sluiten' : 'Close navigation'}
            onClick={closeMobileNavigation}
          />
          <aside
            ref={drawerRef}
            className="drb-app-shell__mobile-drawer"
            id="mobile-navigation"
            role="dialog"
            aria-modal="true"
            aria-label={nl ? 'Mobiele navigatie' : 'Mobile navigation'}
          >
            <AppNavigation
              items={navigation}
              {...(activeNavigationId
                ? { activeItemId: activeNavigationId }
                : {})}
              mobileOnly
              label={nl ? 'Mobiele hoofdnavigatie' : 'Mobile primary'}
              onNavigate={closeMobileNavigation}
            />
          </aside>
        </div>
      ) : null}

      <main className="drb-app-shell__main" id="main-content" tabIndex={-1}>
        {children}
      </main>

      <div className="drb-app-shell__mobile-tabs">
        <AppNavigation
          items={navigation}
          {...(activeNavigationId ? { activeItemId: activeNavigationId } : {})}
          mobileOnly
          label={nl ? 'Mobiele snelkoppelingen' : 'Mobile shortcuts'}
        />
      </div>
    </div>
  )
}

export type {
  ActorPresentation,
  AppNavigationItem,
  WorkspaceOption,
} from './shell-types'
