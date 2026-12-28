import React from 'react'
import { Icon, type IconName } from './Icon'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary = die eine wichtige Taste, danger = loescht etwas, quiet = ohne Rand */
  kind?: 'default' | 'primary' | 'danger' | 'quiet'
  small?: boolean
  icon?: IconName
  btnRef?: React.Ref<HTMLButtonElement>
}
/** Knopf mit Text. */
export function Button({ kind = 'default', small, icon, className, children, btnRef, ...rest }: ButtonProps): React.JSX.Element {
  return (
    <button type="button" ref={btnRef} className={`btn${kind === 'default' ? '' : ` ${kind}`}${small ? ' small' : ''}${className ? ` ${className}` : ''}`} {...rest}>
      {icon && <Icon name={icon} />}{children}
    </button>
  )
}

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'title'> {
  icon: IconName
  /** Was der Knopf tut - Tooltip und Name fuer Bildschirmleser */
  label: string
  /** laengerer Tooltip (Name bleibt label) */
  tip?: string
  size?: number
  active?: boolean
  btnRef?: React.Ref<HTMLButtonElement>
  children?: React.ReactNode
}
/** Knopf nur mit Symbol; ohne Namen gibt es ihn nicht. */
export function IconButton({ icon, label, tip, size, active, className, btnRef, children, ...rest }: IconButtonProps): React.JSX.Element {
  return (
    <button type="button" ref={btnRef} className={`icon-btn${active ? ' active' : ''}${className ? ` ${className}` : ''}`} title={tip ?? label} aria-label={label} aria-pressed={active === undefined ? undefined : active} {...rest}>
      <Icon name={icon} size={size} />{children}
    </button>
  )
}
