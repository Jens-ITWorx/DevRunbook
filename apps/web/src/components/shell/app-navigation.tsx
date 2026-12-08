import type { AppNavigationItem } from './shell-types'

export interface AppNavigationProps {
  readonly items: readonly AppNavigationItem[]
  readonly activeItemId?: string
  readonly mobileOnly?: boolean
  readonly label?: string
  readonly onNavigate?: () => void
}

export function AppNavigation({
  items,
  activeItemId,
  mobileOnly = false,
  label = 'Primary',
  onNavigate,
}: AppNavigationProps) {
  const visibleItems = mobileOnly ? items.filter((item) => item.mobile) : items
  return (
    <nav className="drb-app-navigation" aria-label={label}>
      <ul>
        {visibleItems.map((item) => (
          <li key={item.id}>
            <a
              className="drb-app-navigation__link"
              href={item.href}
              aria-current={item.id === activeItemId ? 'page' : undefined}
              onClick={onNavigate}
            >
              {item.icon ? (
                <span className="drb-app-navigation__icon" aria-hidden="true">
                  {item.icon}
                </span>
              ) : null}
              <span>{item.label}</span>
              {item.badge ? (
                <span className="drb-app-navigation__badge">{item.badge}</span>
              ) : null}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
