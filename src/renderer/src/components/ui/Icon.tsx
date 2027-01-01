// Welle 74: DER Symbolsatz von Forge - 16-px-Feld, Strich 1,5, Farbe = Textfarbe (currentColor). Nirgends sonst Emoji oder Unicode-Zeichen
// als Symbol (docs/design/DESIGN.md, Grundsatz 3). Pfade aus der freigegebenen Vorlage, der Rest im selben Stil ergaenzt.
import React from 'react'

export const ICONS = {
  // aus der Vorlage (docs/design/entwurf.html)
  plus: 'M8 3v10M3 8h10',
  undo: 'M3 6.5h6.5a3.4 3.4 0 0 1 0 6.8H6.5M3 6.5l2.7-2.7M3 6.5l2.7 2.7',
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.3 10.3 13.5 13.5',
  folder: 'M2 4.5V12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3.5H3a1 1 0 0 0-1 1z',
  file: 'M4 2h5l3 3v9H4zM9 2v3h3',
  zit: 'M3 10.5V7.8A3.6 3.6 0 0 1 6.2 4.2M3 7.8h3.4v3.4H3zM9.4 10.5V7.8a3.6 3.6 0 0 1 3.2-3.6M9.4 7.8h3.4v3.4H9.4z',
  copy: 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3',
  pic: 'M3 3h10v10H3zM3 11l3-3 2.5 2.5L10.5 8.5 13 11M6 5.8h.01',
  at: 'M10.4 8a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 0 1 4.8 0zM10.4 5.6v3a1.6 1.6 0 0 0 3.2 0V8a5.6 5.6 0 1 0-2.4 4.6',
  pen: 'M3 13l.7-3L10.5 3.2l2.3 2.3L6 12.3zM9.3 4.4l2.3 2.3',
  term: 'M3 4.5 6.5 8 3 11.5M8.5 12H13',
  check: 'M3 8.5 6.5 12 13 4.5',
  x: 'M4 4l8 8M12 4l-8 8',
  think: 'M8 2.5v2M8 11.5v2M2.5 8h2M11.5 8h2M4.2 4.2l1.3 1.3M10.5 10.5l1.3 1.3M4.2 11.8l1.3-1.3M10.5 5.5l1.3-1.3',
  mark: 'M4.5 2.5h7v11L8 10.8 4.5 13.5z',
  folderNew: 'M14 7.5V6a1 1 0 0 0-1-1H8L6.5 3.5H3a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h5.5M12 9.5v5M9.5 12h5',
  down: 'M4 6.5 8 10.5 12 6.5',
  panel: 'M2.5 3h11v10h-11zM10 3v10',
  gear: 'M3 4.5h6M12 4.5h1M3 11.5h1M7 11.5h6M10.5 3v3M5.5 10v3',
  up: 'M8 13V3.5M4 7.5l4-4 4 4',
  stop: 'M5 5h6v6H5z',
  dots: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  move: 'M2 4.5V12a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1H8L6.5 3.5H3a1 1 0 0 0-1 1zM6 9h4M8.5 7.5 10 9l-1.5 1.5',
  pin: 'M6 2.5h4l-.5 4 2 2.5h-7l2-2.5zM8 9v4.5',
  trash: 'M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.5 9h6l.5-9',
  menu: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11',
  clip: 'M11.5 6.5 7 11a2 2 0 0 1-3-3l5-5a3 3 0 0 1 4 4l-5.5 5.5',
  cam: 'M2.5 5h2.7l1-1.5h3.6l1 1.5h2.7v8h-11zM8 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  globe: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM2.5 8h11M8 2.5c3.5 3.5 3.5 7.5 0 11M8 2.5c-3.5 3.5-3.5 7.5 0 11',
  bg: 'M6 3h7v7M13 3 7.5 8.5M10 9.5V13H3V6h3.5',
  again: 'M12.8 6.5A5 5 0 1 0 13 9M13 3v3.5H9.5',
  aim: 'M3 3l4 10 1.8-4.2L13 7z',
  ask: 'M5.8 6a2.2 2.2 0 1 1 3 2.1c-.6.3-.8.7-.8 1.4M8 12h.01',
  lock: 'M4 7.5h8V13H4zM5.5 7.5v-2a2.5 2.5 0 0 1 5 0v2',
  note: 'M8 2.5c3.3 0 5.5 2.1 5.5 5s-2.2 5-5.5 5c-.7 0-1.4-.1-2-.3l-3 1.3.7-2.6c-.8-.9-1.2-2-1.2-3.4 0-2.9 2.2-5 5.5-5z',
  phone: 'M5 2.5h6v11H5zM7.3 11.5h1.4',
  screen: 'M2.5 3.5h11v7h-11zM6 13h4M8 10.5V13',
  // ergaenzt, gleicher Stil
  mic: 'M8 2a2 2 0 0 0-2 2v3.5a2 2 0 0 0 4 0V4a2 2 0 0 0-2-2zM4 7.5a4 4 0 0 0 8 0M8 11.5V14M6 14h4',
  left: 'M9.5 4 5.5 8l4 4',
  right: 'M6.5 4l4 4-4 4',
  minus: 'M3.5 8h9',
  back: 'M13 8H3.5M7.5 4l-4 4 4 4',
  chart: 'M3 13V8.5M8 13V3M13 13V6',
  graph: 'M4.5 3.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM11.8 5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM6.5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM5.9 5.5l4.5 .8M4.9 6.5l1.2 4M7.7 11l3-3.2',
  star: 'M8 2.3l1.7 3.6 4 .5-2.9 2.7.7 3.9L8 11.1 4.5 13l.7-3.9-2.9-2.7 4-.5z',
  bolt: 'M9 2 3.5 9H8l-1 5 5.5-7H8z',
  deep: 'M8 2.5 13.5 5.5 8 8.5 2.5 5.5zM2.5 8.5 8 11.5l5.5-3',
  box: 'M2.5 5 8 2l5.5 3v6L8 14l-5.5-3zM2.5 5 8 8l5.5-3M8 8v6',
  image: 'M2.5 3h11v10h-11zM2.5 11l3.5-3.5 2.5 2.5 1.5-1.5 3.5 3M10.5 5.5h.01',
  extern: 'M9 3h4v4M13 3 7.5 8.5M11 9.5V13H3V5h3.5',
  into: 'M3 3v3.5a2 2 0 0 0 2 2h8M10 5.5l3 3-3 3',
  enter: 'M13 3.5v3.5a2 2 0 0 1-2 2H3M6 6 3 9l3 3',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  play: 'M5 3.2v9.6L12.5 8z',
  shield: 'M8 2l5 1.8V8c0 3-2.2 5-5 6-2.8-1-5-3-5-6V3.8z',
  branch: 'M4.5 2.5v11M4.5 9.5c4 0 7-1 7-4.5M11.5 2.5a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z',
  warn: 'M8 2.5 14 13H2zM8 6.5v3M8 11.2h.01',
  ban: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM4.2 4.2l7.6 7.6',
  clock: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 5v3.2l2.2 1.3',
  book: 'M8 4c-1.5-1-3.5-1.2-5.5-1v9.5c2-.2 4 0 5.5 1 1.5-1 3.5-1.2 5.5-1V3c-2-.2-4 0-5.5 1zM8 4v9.5',
  skill: 'M8 2.5 9.6 6.1l3.9.4-2.9 2.6.8 3.9L8 11l-3.4 2 .8-3.9-2.9-2.6 3.9-.4z', // aus der Vorlage
  plug: 'M6 2v3.5M10 2v3.5M4.5 5.5h7V8a3.5 3.5 0 0 1-7 0zM8 11.5V14',
  tag: 'M2.5 2.5h5l6 6-5 5-6-6zM5.3 5.3h.01',
  archive: 'M2.5 3h11v3h-11zM3.5 6v7h9V6M6.5 8.5h3',
  save: 'M8 2.5v7.5M4.5 6.5 8 10l3.5-3.5M3 13h10',
  // Welle 74 (aus der Vorlage): Gedaechtnis, Zusammenfassen, Liste, Sprechblase
  pack: 'M3 5h10M4.5 8h7M6 11h4',
  list: 'M6.5 4.5H13M6.5 8H13M6.5 11.5H13M3 4.5h.01M3 8h.01M3 11.5h.01',
  quote: 'M3.5 4h9M3.5 7h9M3.5 10h5',
  laptop: 'M3.5 3.5h9v7h-9zM1.5 13h13',
  folderPlus: 'M14 7.5V6a1 1 0 0 0-1-1H8L6.5 3.5H3a1 1 0 0 0-1 1V12a1 1 0 0 0 1 1h5.5M12 9.5v5M9.5 12h5',
  template: 'M4 2h5l3 3v9H4zM9 2v3h3M6 8.5h4M6 11h4',
  symbol: 'M10.5 3c-2.5-.5-2.5 1.5-3 5s-1 5.5-3 5M5 7h5',
  ring: 'M8 3.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z',
  point: 'M8 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  winMin: 'M3.5 8h9',
  winMax: 'M4 4h8v8H4z',
  winRestore: 'M3.5 5.5h7v7h-7zM5.5 5.5v-2h7v7h-2'
} as const

export type IconName = keyof typeof ICONS

/** Ein Symbol. label = eigener Name fuer Bildschirmleser (sonst ist es reine Zier neben Text bzw. in einem benannten Knopf). */
export function Icon({ name, size = 16, className, label, style }: { name: IconName; size?: number; className?: string; label?: string; style?: React.CSSProperties }): React.JSX.Element {
  return (
    <svg className={`i${className ? ` ${className}` : ''}`} viewBox="0 0 16 16" width={size} height={size} style={style} data-icon={name}
      role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={ICONS[name]} />
    </svg>
  )
}

/** Auf-/Zuklapp-Pfeil: zeigt zu nach rechts, offen nach unten (dreht sich per CSS). */
export function Chevron({ open, className }: { open: boolean; className?: string }): React.JSX.Element {
  return <Icon name="down" size={14} className={`chev${open ? ' open' : ''}${className ? ` ${className}` : ''}`} />
}
