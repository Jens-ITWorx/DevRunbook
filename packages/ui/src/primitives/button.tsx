import type { ButtonHTMLAttributes, ReactNode } from 'react'

import { classNames } from '../lib/class-names'

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'
export type ButtonSize = 'small' | 'medium' | 'large'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant
  readonly size?: ButtonSize
  readonly leadingIcon?: ReactNode
  readonly trailingIcon?: ReactNode
  readonly busy?: boolean
}

export function Button({
  variant = 'primary',
  size = 'medium',
  leadingIcon,
  trailingIcon,
  busy = false,
  disabled,
  className,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={classNames(
        'drb-button',
        `drb-button--${variant}`,
        `drb-button--${size}`,
        className,
      )}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...props}
    >
      {leadingIcon ? (
        <span className="drb-button__icon" aria-hidden="true">
          {leadingIcon}
        </span>
      ) : null}
      <span className="drb-button__label">{children}</span>
      {trailingIcon ? (
        <span className="drb-button__icon" aria-hidden="true">
          {trailingIcon}
        </span>
      ) : null}
    </button>
  )
}
