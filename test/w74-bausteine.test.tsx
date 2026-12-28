// @vitest-environment happy-dom
// Welle 74: gemeinsame Bausteine (components/ui, lib/layers, lib/place) mit echtem DOM: Menue, Untermenue, Rechtsklick, Dialog, Ebenen,
// Tooltip, Hinweis-Zeile, Hell/Dunkel sofort. Nur erfundene Testdaten, Mock-API.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import React, { act, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import Menu, { type MenuEntry } from '../src/renderer/src/components/ui/Menu'
import ContextMenu, { useContextMenu, contextMenuHandlers } from '../src/renderer/src/components/ui/ContextMenu'
import Dialog from '../src/renderer/src/components/ui/Dialog'
import { Tabs } from '../src/renderer/src/components/ui/Tabs'
import { Switch } from '../src/renderer/src/components/ui/Switch'
import TooltipHost, { TIP_DELAY_MS } from '../src/renderer/src/components/ui/Tooltip'
import { ToastLine, WindowToast, pickToast } from '../src/renderer/src/components/ui/Toast'
import { layerCount } from '../src/renderer/src/lib/layers'
import { place } from '../src/renderer/src/lib/place'
import { applySavedLayoutSizes } from '../src/renderer/src/lib/resize'
import Sidebar from '../src/renderer/src/components/Sidebar'
import { bootstrap, dismissToast, getState, setStateForTests, toast } from '../src/renderer/src/state/store'
import { setzeWerte } from '../src/renderer/src/state/einstellungen'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let host: HTMLElement
const show = async (el: React.ReactElement): Promise<void> => { await act(async () => { root.render(el) }) }
const press = async (key: string, o: KeyboardEventInit = {}): Promise<void> => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...o })) }) }
/** Wie ein echter Klick: mousedown (daran haengen die Ebenen), mouseup, click. */
const click = async (el: Element, o: MouseEventInit = {}): Promise<void> => {
  await act(async () => { el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, ...o })) })
  if (el.isConnected) await act(async () => { el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); (el as HTMLElement).click() })
}
const items = (): string[] => [...document.querySelectorAll('[role^="menuitem"]')].map((x) => x.querySelector('.mi-label')!.textContent!)
const byText = (t: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent!.includes(t))!
const focused = (): string => document.activeElement?.textContent ?? ''

beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(async () => { await act(async () => { root.unmount() }); host.remove(); vi.useRealTimers(); expect(layerCount()).toBe(0) })

describe('Platz im Fenster (place)', () => {
  const btn = { left: 100, right: 140, top: 100, bottom: 130 }
  it('unter dem Knopf, links- oder rechtsbündig oder mittig', () => {
    expect(place(btn, 200, 300, 1000, 800, 'bottom-start')).toMatchObject({ left: 100, top: 136, flipped: false })
    expect(place({ ...btn, left: 500, right: 540 }, 200, 300, 1000, 800, 'bottom-end')).toMatchObject({ left: 340, top: 136 })
    expect(place({ ...btn, left: 500, right: 540 }, 200, 300, 1000, 800, 'bottom')).toMatchObject({ left: 420 })
  })
  it('dreht am unteren und oberen Rand, statt abzuschneiden', () => {
    const low = { left: 100, right: 140, top: 700, bottom: 730 }
    const p = place(low, 200, 300, 1000, 800, 'bottom-start')
    expect(p).toMatchObject({ top: 394, flipped: true })
    expect(place(btn, 200, 300, 1000, 800, 'top-start')).toMatchObject({ top: 136, flipped: true })
  })
  it('passt nichts ganz, bleibt es im Fenster und bekommt eine Höhe zum Rollen', () => {
    const p = place({ left: 10, right: 50, top: 300, bottom: 330 }, 200, 2000, 400, 600, 'bottom-start')
    expect(p.top).toBeGreaterThanOrEqual(8)
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(592)
  })
  it('an der Maus: rechts unten klappt es nach links oben auf; Untermenü weicht zur anderen Seite aus', () => {
    expect(place({ left: 990, right: 990, top: 790, bottom: 790 }, 200, 180, 1000, 800, 'point')).toMatchObject({ left: 790, top: 610 })
    expect(place({ left: 700, right: 900, top: 100, bottom: 134 }, 220, 200, 1000, 800, 'right-start', 2)).toMatchObject({ left: 478, flipped: true })
  })
})

describe('Menü', () => {
  function Demo({ entries, onRun }: { entries: MenuEntry[]; onRun?: () => void }): React.JSX.Element {
    const ref = useRef<HTMLButtonElement>(null)
    const [open, setOpen] = useState(false)
    void onRun
    return <><button type="button" ref={ref} onClick={() => setOpen((o) => !o)}>Auslöser</button><p>Text daneben</p>{open && <Menu anchor={ref} label="Probe" onClose={() => setOpen(false)} entries={entries} />}</>
  }
  const run = vi.fn()
  const sub = vi.fn()
  const entries: MenuEntry[] = [
    { icon: 'pen', label: 'Umbenennen', keys: 'F2', hint: 'Hilfe', run }, { label: 'Gesperrt', disabled: true, run }, false, { sep: true },
    { label: 'Mehr', sub: [{ label: 'Eins', run: sub }, { label: 'Zwei' }] }, { label: 'Löschen', danger: true, keys: 'Entf', run }
  ]
  const openMenu = async (): Promise<void> => { await show(<Demo entries={entries} />); byText('Auslöser').focus(); await click(byText('Auslöser')) }
  beforeEach(() => { run.mockClear(); sub.mockClear() })

  it('erster Eintrag hat den Fokus; Pfeile laufen im Kreis und überspringen Gesperrtes, Pos1/Ende springen', async () => {
    await openMenu()
    expect(document.querySelector('[role="menu"]')!.getAttribute('aria-label')).toBe('Probe')
    expect(items()).toEqual(['Umbenennen', 'Gesperrt', 'Mehr', 'Löschen'])
    expect(focused()).toContain('Umbenennen')
    await press('ArrowDown'); expect(focused()).toContain('Mehr')
    await press('End'); expect(focused()).toContain('Löschen')
    await press('ArrowDown'); expect(focused()).toContain('Umbenennen')
    await press('ArrowUp'); expect(focused()).toContain('Löschen')
    await press('Home'); expect(focused()).toContain('Umbenennen')
    expect(document.querySelector('.mi-keys')!.textContent).toBe('F2')
  })
  it('Klick auf einen Eintrag führt ihn aus und schließt; Gesperrtes tut nichts', async () => {
    await openMenu()
    await click(byText('Gesperrt'))
    expect(run).not.toHaveBeenCalled()
    await click(byText('Löschen'))
    expect(run).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[role="menu"]')).toBeNull()
  })
  it('Escape schließt und gibt dem Auslöser den Fokus zurück; Klick daneben schließt; Klick auf den Auslöser schaltet um', async () => {
    await openMenu()
    await press('Escape')
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(focused()).toBe('Auslöser')
    await click(byText('Auslöser'))
    await click(host.querySelector('p')!)
    expect(document.querySelector('[role="menu"]')).toBeNull()
    await click(byText('Auslöser')); await click(byText('Auslöser'))
    expect(document.querySelector('[role="menu"]')).toBeNull() // nicht zu und gleich wieder auf
  })
  it('Untermenü: Pfeil rechts öffnet mit Fokus, Pfeil links geht zurück, Escape schließt nur dieses; Auswahl schließt alles', async () => {
    await openMenu()
    await press('ArrowDown')
    await press('ArrowRight')
    expect(document.querySelectorAll('[role="menu"]')).toHaveLength(2)
    expect(focused()).toBe('Eins')
    await press('ArrowDown'); expect(focused()).toBe('Zwei')
    await press('ArrowLeft')
    expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1)
    expect(focused()).toContain('Mehr')
    await press('Enter')
    await press('Escape')
    expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1)
    await click(byText('Mehr'))
    await click(byText('Eins'))
    expect(sub).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[role="menu"]')).toBeNull()
  })
  it('Rechtsklick öffnet an der Maus ohne Vorauswahl, Umschalt+F10 am Element mit Fokus auf dem ersten Eintrag; Rollen schließt', async () => {
    function Row(): React.JSX.Element {
      const m = useContextMenu()
      const h = contextMenuHandlers(m.open)
      return <div role="button" tabIndex={0} onContextMenu={h.onContextMenu} onKeyDown={(e) => { h.onKeyDown(e) }}>Zeile{m.at && <ContextMenu at={m.at} entries={[{ label: 'Öffnen', run }]} onClose={m.close} />}</div>
    }
    await show(<Row />)
    const row = host.querySelector<HTMLElement>('[role="button"]')!
    await act(async () => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 50 })) })
    expect(document.querySelector<HTMLElement>('[role="menu"]')!.style.left).toBe('40px')
    expect(document.activeElement!.getAttribute('role')).toBe('menu')
    await act(async () => { document.dispatchEvent(new Event('scroll')) })
    expect(document.querySelector('[role="menu"]')).toBeNull()
    row.focus()
    await press('F10', { shiftKey: true })
    expect(focused()).toBe('Öffnen')
    await press('Escape')
    expect(document.activeElement).toBe(row)
  })
})

describe('Projektmenü der Seitenleiste (Welle 18c)', () => {
  it('Klick auf „Projekt löschen …“ kommt an (mousedown im Menü schließt es nicht), Klick daneben schließt nur', async () => {
    await bootstrap()
    const cwd = getState().sessions.find((s) => !s.noFolder)!.cwd
    await act(async () => { root.render(<Sidebar />) })
    const kopf = host.querySelector<HTMLElement>(`[data-proj="${CSS.escape(cwd)}"] .pj`)!
    const rechts = async (): Promise<void> => { await act(async () => { kopf.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })) }) }
    await rechts()
    expect(document.querySelector('[role="menu"]')).not.toBeNull()
    await click(host.querySelector('.brand')!)
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.querySelector('.pd-dialog')).toBeNull()
    await rechts()
    await click(byText('Projekt löschen'))
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.querySelector('.pd-dialog')).not.toBeNull()
    expect(cwd).toBeTruthy()
    await press('Escape')
    expect(document.querySelector('.pd-dialog')).toBeNull()
  })
})

describe('Dialog und Ebenen', () => {
  function TwoLayers({ onA, onB, busy }: { onA: () => void; onB: () => void; busy?: boolean }): React.JSX.Element {
    const [menu, setMenu] = useState(true)
    return (
      <Dialog title="Erfundener Dialog" onClose={onA} busy={busy} actions={<button type="button">Fertig</button>}>
        <input aria-label="Feld" autoFocus />
        {menu && <Menu anchor={{ x: 5, y: 5 }} focus="none" entries={[{ label: 'Punkt' }]} onClose={() => { onB(); setMenu(false) }} />}
      </Dialog>
    )
  }
  it('Escape schließt immer nur die oberste Ebene', async () => {
    const a = vi.fn(); const b = vi.fn()
    await show(<TwoLayers onA={a} onB={b} />)
    await press('Escape')
    expect([b.mock.calls.length, a.mock.calls.length]).toEqual([1, 0])
    await press('Escape')
    expect(a).toHaveBeenCalledTimes(1)
  })
  it('Klick im Dialog schließt das Menü darüber, aber nicht den Dialog; Mausdruck auf den Hintergrund schließt ihn', async () => {
    const a = vi.fn(); const b = vi.fn()
    await show(<TwoLayers onA={a} onB={b} />)
    await click(document.querySelector('.dialog-title')!)
    expect([b.mock.calls.length, a.mock.calls.length]).toEqual([1, 0])
    await click(document.querySelector('.overlay')!)
    expect(a).toHaveBeenCalledTimes(1)
  })
  it('während eine Aktion läuft, lässt er sich nicht schließen', async () => {
    const a = vi.fn()
    await show(<Dialog title="Läuft" onClose={a} busy>Inhalt</Dialog>)
    await press('Escape'); await click(document.querySelector('.overlay')!)
    expect(a).not.toHaveBeenCalled()
  })
  it('Fokus geht hinein und danach zum Auslöser zurück', async () => {
    function Demo(): React.JSX.Element { const [o, setO] = useState(false); return <><button type="button" onClick={() => setO(true)}>Auf</button>{o && <Dialog title="T" onClose={() => setO(false)}>x</Dialog>}</> }
    await show(<Demo />)
    byText('Auf').focus(); await click(byText('Auf'))
    expect(document.querySelector('.dialog')!.contains(document.activeElement)).toBe(true)
    await press('Escape')
    expect(focused()).toBe('Auf')
  })
})

describe('Reiter und Schalter', () => {
  it('Reiter: Pfeiltasten wählen, nur der gewählte ist mit Tab erreichbar', async () => {
    const pick = vi.fn()
    await show(<Tabs label="Probe" value="b" onChange={pick} items={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]} />)
    const tabs = [...host.querySelectorAll<HTMLElement>('[role="tab"]')]
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false'])
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, 0, -1])
    tabs[1].focus(); await press('ArrowRight')
    expect(pick).toHaveBeenCalledWith('c')
  })
  it('Schalter meldet den neuen Wert und nennt sich „switch“', async () => {
    const on = vi.fn()
    await show(<Switch checked={false} onChange={on} />)
    const sw = host.querySelector<HTMLInputElement>('[role="switch"]')!
    await act(async () => { sw.click() })
    expect(on).toHaveBeenCalledWith(true)
  })
})

describe('Tooltip', () => {
  it('zeigt den vorhandenen title nach kurzer Zeit selbst an und gibt ihn danach unverändert zurück', async () => {
    vi.useFakeTimers()
    await show(<><button type="button" title="Hilfetext zum Knopf">Knopf</button><TooltipHost /></>)
    const b = byText('Knopf')
    await act(async () => { b.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })) })
    expect(document.querySelector('.tooltip')).toBeNull()
    await act(async () => { vi.advanceTimersByTime(TIP_DELAY_MS) })
    expect(document.querySelector('.tooltip')!.textContent).toBe('Hilfetext zum Knopf')
    await act(async () => { b.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })) })
    expect(document.querySelector('.tooltip')).toBeNull()
    expect(b.title).toBe('Hilfetext zum Knopf')
  })
})

describe('Hinweis-Zeile', () => {
  beforeEach(() => setStateForTests({ toasts: [] }))
  it('zeigt eine Zeile; ein Fehler wird nicht von einer Nebensache verdrängt; Aktion und Schließen gehen', async () => {
    const undo = vi.fn()
    await show(<WindowToast />)
    await act(async () => { toast('Erfundener Fehler', 'error'); toast('Gespeichert', 'success') })
    expect(host.querySelectorAll('.toast')).toHaveLength(1)
    expect(host.textContent).toContain('Erfundener Fehler')
    expect(host.querySelector('.toast')!.getAttribute('role')).toBe('alert')
    await act(async () => { toast('Gelöscht', 'info', { action: { label: 'Rückgängig', run: undo } }) })
    await click(byText('Rückgängig'))
    expect(undo).toHaveBeenCalledTimes(1)
    await act(async () => { getState().toasts.forEach((t) => dismissToast(t.id)) })
    expect(host.querySelector('.toast')).toBeNull()
    expect(pickToast([])).toBeNull()
  })
  it('Dialog offen: neue Hinweise stehen im Dialog, ältere bleiben dahinter; ohne Dialog wieder im Fenster', async () => {
    await act(async () => { toast('Vorher', 'error') })
    const Demo = ({ open }: { open: boolean }): React.JSX.Element => <><WindowToast className="fenster" />{open && <Dialog title="D" onClose={() => undefined}>x</Dialog>}</>
    await show(<Demo open={false} />)
    expect(document.querySelector('.fenster')).not.toBeNull()
    await show(<Demo open />)
    expect(document.querySelector('.toast')).toBeNull()
    await act(async () => { toast('Im Dialog', 'success') })
    expect(document.querySelector('.dialog .toast')!.textContent).toContain('Im Dialog')
    expect(document.querySelector('.fenster')).toBeNull()
    await show(<Demo open={false} />)
    expect(document.querySelector('.fenster')).not.toBeNull()
  })
  it('ToastLine ohne Hinweis zeichnet nichts', async () => { await show(<ToastLine />); expect(host.innerHTML).toBe('') })
})

describe('Aussehen sofort', () => {
  beforeAll(async () => { await bootstrap() })
  it('das Aussehen stellt data-theme und data-akzent um und speichert', async () => {
    await setzeWerte({ 'ui.theme': 'light' })
    await setzeWerte({ 'ui.akzent': 'stahl' })
    expect(document.documentElement.dataset).toMatchObject({ theme: 'light', akzent: 'stahl' })
    expect(getState().settings.ui).toMatchObject({ theme: 'light', akzent: 'stahl' })
    await setzeWerte({ 'ui.theme': 'dark', 'ui.akzent': 'glut' })
  })
  it('gespeicherte alte Standardbreiten (Leiste 220, Eingabe 860) werden zum neuen Maß, eigene bleiben', () => {
    const css = document.documentElement.style
    applySavedLayoutSizes({ sidebar: 220 })
    expect(css.getPropertyValue('--sb-w')).toBe('')
    applySavedLayoutSizes({ sidebar: 300 })
    expect(css.getPropertyValue('--sb-w')).toBe('300px')
    applySavedLayoutSizes({ sidebar: 252 })
  })
})
