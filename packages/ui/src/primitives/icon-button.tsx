import type { ButtonHTMLAttributes, ReactNode } from 'react'

import { classNames } from '../lib/class-names'
import type { ButtonSize, ButtonVariant } from './button'

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  readonly label: string
  readonly icon: ReactNode
  readonly variant?: ButtonVariant
  readonly size?: ButtonSize
  readonly busy?: boolean
}

export function IconButton({
  label,
  icon,
  variant = 'quiet',
  size = 'medium',
  busy = false,
  disabled,
  className,
  type = 'button',
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={classNames(
        'drb-icon-button',
        `drb-icon-button--${variant}`,
        `drb-icon-button--${size}`,
        className,
      )}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      {...props}
    >
      <span aria-hidden="true">{icon}</span>
    </button>
  )
}
