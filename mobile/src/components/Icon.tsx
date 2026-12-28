// Symbole der App: dieselben wie am PC (components/ui/Icon.tsx), dazu die wenigen, die es nur am Handy gibt.
import { ICONS as PC_ICONS } from '../../../src/renderer/src/components/ui/Icon'

const HANDY = {
  bg: 'M6 3h7v7M10 6v7H3V6z',
  chat: 'M8 2.5c3.3 0 5.500 2.1 5.500 5s-2.2 5-5.500 5c-.7 0-1.4-.1-2-.3L3 13.500l.7-2.6C2.9 10 2.5 8.9 2.5 7.500c0-2.9 2.2-5 5.500-5z',
  end: 'M8 3v10M4 9l4 4 4-4',
  foldplus: 'M14 7.500V6a1 1 0 0 0-1-1H8L6.500 3.500H3a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h5.500M12 9.500v5M9.500 12h5',
  hand: 'M4 8l3 3 5.500-6.500M2.500 3h7',
  info: 'M8 2.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM8 7.500V11M8 5.300h.01',
  lade: 'M8 2.500v7.500M5 7.200l3 3 3-3M3 13h10',
  link: 'M6.500 9.500l3-3M7.500 4.800 9 3.300a2.500 2.500 0 0 1 3.700 3.700l-1.500 1.500M8.500 11.200 7 12.700A2.500 2.500 0 0 1 3.300 9l1.500-1.500',
  pic: 'M3 3h10v10H3zM3 11l3-3 2.500 2.500L10.500 8.500 13 11M6 5.800h.01',
  qr: 'M2.500 2.500h4v4h-4zM9.500 2.500h4v4h-4zM2.500 9.500h4v4h-4zM9.500 9.500h1.500v1.500M13.500 9.500v4H11',
  share: 'M8 10V2.500M5 5.300l3-2.800 3 2.800M3 9.500V13h10V9.500',
  mehr: 'M8 3.500h.01M8 8h.01M8 12.500h.01'
} as const

export type IconName = keyof typeof PC_ICONS | keyof typeof HANDY
const ALLE: Record<string, string> = { ...PC_ICONS, ...HANDY }

export function Icon({ name, className }: { name: IconName; className?: string }): React.JSX.Element {
  return (
    <svg className={`i${className ? ` ${className}` : ''}`} viewBox="0 0 16 16" aria-hidden data-icon={name} style={name === 'mehr' ? { strokeWidth: 2 } : undefined}>
      <path d={ALLE[name] ?? ALLE['plug']} />
    </svg>
  )
}
