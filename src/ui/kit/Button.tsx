import type { LucideIcon } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import css from './kit.module.css'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: 'plain' | 'primary' | 'quiet'
  icon?: LucideIcon
  wide?: boolean
  children: ReactNode
}

export function Button({ kind = 'plain', icon: Icon, wide, children, className = '', type = 'button', ...rest }: ButtonProps) {
  const look = [css.button, kind === 'plain' ? '' : css[kind], wide ? css.wide : '', className].filter(Boolean).join(' ')
  return (
    <button type={type} className={look} {...rest}>
      {Icon && <Icon aria-hidden />}
      {children}
    </button>
  )
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  label: string
  icon: LucideIcon
  kind?: 'plain' | 'primary' | 'quiet'
  /** Set for buttons that stay on or off. */
  pressed?: boolean
}

export function IconButton({ label, icon: Icon, kind = 'quiet', pressed, className = '', ...rest }: IconButtonProps) {
  const look = [css.button, css.icon, kind === 'plain' ? '' : css[kind], className].filter(Boolean).join(' ')
  return (
    <button type="button" className={look} aria-label={label} title={label} aria-pressed={pressed} {...rest}>
      <Icon aria-hidden />
    </button>
  )
}
