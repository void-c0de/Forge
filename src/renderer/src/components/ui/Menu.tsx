// Welle 74: ein Menue fuer alles - am Knopf oder an der Maus, Pfeiltasten, Untermenue zur Seite, Kuerzel rechts, Escape.
// Zwei Wege: <Menu entries=[…]> fuer gewoehnliche Listen, <MenuPanel> + <MenuItem> fuer Menues mit eigenem Inhalt (Modell, Vorlagen).
import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import Popover, { type Anchor } from './Popover'
import { Icon, type IconName } from './Icon'
import type { Placement } from '../../lib/place'

export interface MenuAction {
  id?: string
  icon?: IconName
  label: string
  /** zweite, leisere Zeile */
  desc?: string
  /** Hilfetext beim Ueberfahren */
  hint?: string
  /** Kuerzel rechts, z. B. "F2" */
  keys?: string
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  className?: string
  /** Untermenue zur Seite */
  sub?: MenuEntry[]
  run?: () => void
  /** nach dem Klick offen lassen (Schalter) */
  keepOpen?: boolean
}
export type MenuEntry = MenuAction | { sep: true } | { head: string } | null | false | undefined

const ITEMS = '[role^="menuitem"]:not([disabled]):not([aria-disabled="true"])'
export function menuItemsOf(root: HTMLElement | null): HTMLElement[] { return root ? Array.from(root.querySelectorAll<HTMLElement>(ITEMS)) : [] }

/** Pfeiltasten, Pos1/Ende innerhalb EINER Menueflaeche. true = Taste verbraucht. */
export function menuKey(root: HTMLElement | null, e: { key: string; preventDefault(): void }): boolean {
  const down = e.key === 'ArrowDown'
  if (!down && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return false
  const items = menuItemsOf(root)
  if (!items.length) return false
  e.preventDefault()
  const i = items.indexOf(document.activeElement as HTMLElement)
  const n = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : down ? (i + 1) % items.length : i <= 0 ? items.length - 1 : i - 1
  items[n].focus()
  return true
}

/** Schliesst das ganze Menue (auch aus einem Untermenue heraus). */
const CloseAll = createContext<() => void>(() => undefined)
export function useCloseMenu(): () => void { return useContext(CloseAll) }

export interface MenuPanelProps {
  anchor: Anchor
  placement?: Placement
  onClose: (viaKey: boolean) => void
  children: React.ReactNode
  label?: string
  className?: string
  gap?: number
  /** Womit die Tastatur anfaengt: gewaehlter/erster Eintrag (Standard), nur die Flaeche (Mausmenue) oder nichts. */
  focus?: 'item' | 'panel' | 'none'
  onKeyDown?: (e: React.KeyboardEvent) => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  popRef?: React.RefObject<HTMLDivElement | null>
  watch?: unknown
}

/** Menueflaeche mit Tastaturbedienung; Inhalt frei. */
export function MenuPanel({ anchor, placement, onClose, children, label, className, gap, focus = 'item', onKeyDown, onMouseEnter, onMouseLeave, popRef, watch }: MenuPanelProps): React.JSX.Element {
  const own = useRef<HTMLDivElement>(null)
  const ref = popRef ?? own
  const parentClose = useContext(CloseAll)
  const nested = placement === 'right-start'
  useLayoutEffect(() => {
    if (focus === 'none') return
    if (focus === 'panel') { ref.current?.focus({ preventScroll: true }); return }
    const items = menuItemsOf(ref.current)
    ;(items.find((x) => x.getAttribute('aria-checked') === 'true') ?? items[0] ?? ref.current)?.focus()
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps
  const key = (e: React.KeyboardEvent): void => {
    if (!ref.current?.contains(e.target as Node)) return // Taste kam aus einem Untermenue (React reicht sie durch das Portal hoch)
    onKeyDown?.(e)
    if (e.defaultPrevented || (e.target as HTMLElement).tagName === 'INPUT') return
    if (menuKey(ref.current, e)) return
    if (e.key === 'Tab') { e.preventDefault(); onClose(true) }
  }
  return (
    <CloseAll.Provider value={nested ? parentClose : () => onClose(false)}>
      <Popover anchor={anchor} placement={placement} onClose={onClose} role="menu" label={label} className={`menu-pop${className ? ` ${className}` : ''}`} gap={gap}
        onKeyDown={key} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave} popRef={ref} watch={watch}>
        {children}
      </Popover>
    </CloseAll.Provider>
  )
}

export interface MenuItemProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  icon?: IconName
  /** leere Symbolspalte, damit die Texte untereinander stehen */
  iconSlot?: boolean
  desc?: React.ReactNode
  keys?: React.ReactNode
  hint?: string
  checked?: boolean
  danger?: boolean
  /** 'checkbox' = Schalter, sonst Auswahl aus mehreren */
  kind?: 'item' | 'radio' | 'checkbox'
  arrow?: boolean
  btnRef?: React.Ref<HTMLButtonElement>
}

export function MenuItem({ icon, iconSlot, desc, keys, hint, checked, danger, kind = 'item', arrow, btnRef, className, children, ...rest }: MenuItemProps): React.JSX.Element {
  const role = kind === 'radio' ? 'menuitemradio' : kind === 'checkbox' ? 'menuitemcheckbox' : 'menuitem'
  return (
    <button type="button" ref={btnRef} role={role} aria-checked={kind === 'item' ? undefined : !!checked} title={hint}
      className={`mi${checked ? ' active' : ''}${danger ? ' danger' : ''}${className ? ` ${className}` : ''}`} {...rest}>
      {icon ? <Icon name={icon} /> : iconSlot ? <span className="i" aria-hidden /> : null}
      <span className="mi-label">{children}{desc ? <span className="mi-desc">{desc}</span> : null}</span>
      {keys ? <span className="mi-keys">{keys}</span> : null}
      {kind !== 'item' ? <span className="mi-check" aria-hidden>{checked ? <Icon name="check" /> : null}</span> : null}
      {arrow ? <Icon name="right" size={14} className="mi-arrow" /> : null}
    </button>
  )
}

/** Eintrag mit Untermenue: oeffnet beim Ueberfahren, mit Klick, Enter oder Pfeil rechts; Pfeil links geht zurueck. */
export function SubMenu({ children, panel, panelLabel, className, open: controlled, onOpenChange, ...item }: MenuItemProps & {
  panel: React.ReactNode; panelLabel?: string; open?: boolean; onOpenChange?: (o: boolean) => void
}): React.JSX.Element {
  const [own, setOwn] = useState(false)
  const open = controlled ?? own
  const setOpen = (o: boolean): void => { setOwn(o); onOpenChange?.(o) }
  const viaKey = useRef(false)
  const row = useRef<HTMLButtonElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const later = (o: boolean): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { viaKey.current = false; setOpen(o) }, o ? 90 : 220)
  }
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const byKey = (e: React.KeyboardEvent): void => {
    if (e.key !== 'ArrowRight' && e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.stopPropagation()
    viaKey.current = true
    setOpen(true)
  }
  return (
    <>
      <MenuItem {...item} btnRef={row} arrow className={`${className ?? ''}${open ? ' open' : ''}`} aria-haspopup="menu" aria-expanded={open}
        onClick={() => { viaKey.current = false; setOpen(true) }} onKeyDown={byKey} onMouseEnter={() => later(true)} onMouseLeave={() => later(false)}>{children}</MenuItem>
      {open && (
        <MenuPanel anchor={row} placement="right-start" gap={2} label={panelLabel} focus={viaKey.current ? 'item' : 'none'}
          onClose={(k) => { setOpen(false); if (k) row.current?.focus() }}
          onKeyDown={(e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); setOpen(false); row.current?.focus() } }}
          onMouseEnter={() => { if (timer.current) clearTimeout(timer.current) }} onMouseLeave={() => later(false)}>
          {panel}
        </MenuPanel>
      )}
    </>
  )
}

function Entries({ entries }: { entries: MenuEntry[] }): React.JSX.Element {
  const close = useCloseMenu()
  const list = entries.filter((e): e is Exclude<MenuEntry, null | false | undefined> => !!e)
  const slot = list.some((e) => 'label' in e && !!e.icon)
  return (
    <>
      {list.map((e, i) => {
        if ('sep' in e) return <hr key={i} role="separator" />
        if ('head' in e) return <div key={i} className="mi-head"><span className="mi-label" title={e.head}>{e.head}</span></div>
        const common = { icon: e.icon, iconSlot: slot, desc: e.desc, keys: e.keys, hint: e.hint, danger: e.danger, disabled: e.disabled, 'aria-disabled': e.disabled || undefined, className: e.className }
        if (e.sub) return <SubMenu key={e.id ?? i} {...common} panelLabel={e.label} panel={<Entries entries={e.sub} />}>{e.label}</SubMenu>
        return (
          <MenuItem key={e.id ?? i} {...common} kind={e.checked === undefined ? 'item' : e.keepOpen ? 'checkbox' : 'radio'} checked={e.checked}
            onClick={() => { if (!e.keepOpen) close(); e.run?.() }}>{e.label}</MenuItem>
        )
      })}
    </>
  )
}

/** Gewoehnliches Menue aus einer Liste; children = Fusszeile darunter, before = Kopf darueber. */
export default function Menu({ entries, children, before, ...panel }: Omit<MenuPanelProps, 'children'> & { entries: MenuEntry[]; children?: React.ReactNode; before?: React.ReactNode }): React.JSX.Element {
  return <MenuPanel {...panel}>{before}<Entries entries={entries} />{children}</MenuPanel>
}
