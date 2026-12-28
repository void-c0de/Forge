// @vitest-environment happy-dom
// Welle 74, Teil "Ordner": Projektleiste, Fenster „Neues Projekt“, Ordner wählen, Dateibaum, Datei-Ansicht, „@“ und die Rückfrage - bedient
// wie von Hand im echten DOM gegen die Mock-API (erfundene Projekte aus der Vorlage).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  return { getApi: () => api, isMock: () => true }
})
import App from '../src/renderer/src/App'
import { getApi } from '../src/renderer/src/state/api'
import { getState, newSession, openPanel, openSession, send, setStateForTests, toggleTree } from '../src/renderer/src/state/store'
import { bereich, dazu, entwurfOrdner, projektFenster, projektFensterZu, waehleProjekt } from '../src/renderer/src/state/ordner'
import { baumVergessen } from '../src/renderer/src/components/ordner/Baum'
import { eltern, erwaehnung, stelleVon, zeigePfad } from '../src/renderer/src/lib/baum'
import { ausschnitt, zeilenHtml } from '../src/renderer/src/lib/codezeilen'
import { summiere } from '../src/renderer/src/lib/geaendert'
import type { FolderInfo } from '../src/core/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const W = 'C:\\Projekte\\wetter-app', D = 'C:\\Projekte\\design-system'
let root: Root
const $ = (s: string): HTMLElement | null => document.querySelector(s)
const $$ = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)]
const mit = (s: string, t: string): HTMLElement => { const e = $$(s).find((x) => x.textContent?.includes(t)); if (!e) throw new Error(`${s} „${t}“ fehlt: ${$$(s).map((x) => x.textContent).join(' | ').slice(0, 400)}`); return e }
const klick = (e: HTMLElement | null): Promise<void> => act(async () => { e!.click(); await new Promise((r) => setTimeout(r, 20)) })
/** Auf einen Zustand warten statt auf Zeit: unter Last dauert dasselbe laenger. */
const bis = (f: () => unknown): Promise<void> => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 5)) }); if (!f()) throw new Error('noch nicht so weit') }, { timeout: 10_000, interval: 10 })
const warte = (ms = 60): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)) })
const tippe = (e: HTMLElement | null, v: string): Promise<void> => act(async () => {
  Object.getOwnPropertyDescriptor(e!.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(e, v)
  e!.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 30))
})
const taste = (e: Element | null, key: string, x: KeyboardEventInit = {}): Promise<void> => act(async () => { e!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...x })); await new Promise((r) => setTimeout(r, 20)) })

beforeEach(async () => {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true })
  baumVergessen()
  localStorage.clear()
  setStateForTests({ drafts: {} }) // Entwuerfe bleiben beim Wechsel erhalten, auch der des neuen Chats
  document.body.innerHTML = '<div id="root"></div>'
  root = createRoot($('#root')!)
  await act(async () => { root.render(<App />); await new Promise((r) => setTimeout(r, 40)) })
  await act(async () => {
    await getApi().folders!.saveProject({ name: 'notizen', folders: [{ path: 'C:\\Projekte\\notizen', access: 'aendern' }] })
    await getApi().folders!.saveProject({ name: 'wetter-app', folders: [{ path: W, access: 'aendern' }] })
    setStateForTests({ projects: await getApi().projects.list(), entwuerfe: [], entwurf: null, drafts: {} }) // kein getippter Text vom vorigen Test
    await newSession(W)
    await new Promise((r) => setTimeout(r, 40))
  })
})
afterEach(async () => { await act(async () => { projektFensterZu(); root.unmount() }) })

describe('Projektleiste am Eingabefeld', () => {
  it('zeigt Projekt, Pfad und weitere Ordner; Projekt wechseln, „Ohne Projekt“ mit eigenem Ordner', async () => {
    expect($('.leiste .haupt')!.textContent).toBe('wetter-app')
    expect($('.leiste .lp')!.textContent).toBe(W)
    await klick($('.leiste .haupt'))
    expect($$('.projekt-menue [role^="menuitem"]').map((e) => e.querySelector('.mi-label')?.firstChild?.textContent ?? e.textContent)).toEqual(expect.arrayContaining(['wetter-app', 'notizen', 'Ohne Projekt', 'Neues Projekt …']))
    await klick(mit('.projekt-menue [role^="menuitem"]', 'Ohne Projekt'))
    expect(getState().draftCwd).toBeNull()
    expect($('.leiste .plus2')!.textContent).toContain('Ordner wählen')
    await act(async () => { await dazu([{ path: D }, { path: 'D:\\Vorlagen' }]) })
    expect(entwurfOrdner()).toEqual({ cwd: D, loose: true, folders: [{ path: 'D:\\Vorlagen', access: 'lesen' }] })
    expect($$('.leiste .lo').map((e) => e.textContent)).toEqual(['Ohne Projekt', 'design-system', 'Vorlagen', ''])
    // „Neuer Chat“ holt denselben noch leeren Chat ohne Projekt, samt seinen Ordnern; das Plus am Projekt beginnt einen darin
    await act(async () => { await newSession(W) })
    expect(getState().draftCwd).toBe(W)
    expect(entwurfOrdner()).toEqual({ cwd: W })
    await act(async () => { await newSession() })
    expect(getState().draftCwd).toBeNull()
    expect(entwurfOrdner().cwd).toBe(D)
    await act(async () => { waehleProjekt(W) })
    expect(getState().draftCwd).toBe(W)
  })

  it('Ordner wählen: anhaken, schon dabei ist gesperrt, Pfad einfügen, gesperrter Pfad mit Grund, mehrere auf einmal', async () => {
    await klick($('.leiste .plus2'))
    await warte()
    expect(mit('.ow .oz', 'wetter-app').hasAttribute('disabled')).toBe(true)
    expect(mit('.of2 button', 'Hinzufügen').hasAttribute('disabled')).toBe(true)
    await klick(mit('.ow .oz', 'design-system'))
    await tippe($('.ow input'), 'C:\\Windows\\System32')
    await warte(180)
    expect($('.ow .oz')!.textContent).toContain('Betriebssystems')
    expect($('.ow .oz')!.hasAttribute('disabled')).toBe(true)
    await tippe($('.ow input'), '"D:\\Neu\\bilder\\"')
    await warte(180)
    await taste($('.ow input'), 'Enter')
    expect(mit('.of2 button', '2 hinzufügen')).toBeTruthy()
    await taste($('.ow input'), 'Enter')
    await warte()
    expect(bereich().folders.map((f) => [f.name, f.access])).toEqual([['wetter-app', 'aendern'], ['design-system', 'lesen'], ['bilder', 'lesen']])
    const t = getState().toasts.at(-1)!
    expect(t.text).toContain('sind dabei. Kostet keine Token.')
    await act(async () => { t.action!.run(); await new Promise((r) => setTimeout(r, 30)) })
    expect(bereich().folders).toHaveLength(1)
  })

  it('Klick auf einen Ordner: Recht ändern, zum Hauptordner machen, herausnehmen', async () => {
    await act(async () => { await dazu([{ path: D }]) })
    await klick(mit('.leiste .lo', 'design-system'))
    await klick(mit('.ordner-menue [role^="menuitem"]', 'Darf ändern'))
    await warte()
    expect(bereich().folders[1]!.access).toBe('aendern')
    await klick(mit('.leiste .lo', 'design-system'))
    await klick(mit('.ordner-menue [role^="menuitem"]', 'Zum Hauptordner machen'))
    await warte()
    expect(bereich().folders.map((f) => f.name)).toEqual(['design-system', 'wetter-app'])
    expect(getState().draftCwd).toBe(D)
    await klick(mit('.leiste .lo', 'wetter-app'))
  })
})

describe('Fenster „Neues Projekt“', () => {
  it('Anlegen erst mit Name und Ordner; neuer Ordner folgt dem Namen; Rolle, entfernen, Escape', async () => {
    await act(async () => { projektFenster(); await new Promise((r) => setTimeout(r, 40)) })
    const anlegen = (): HTMLElement => mit('.dlg .df button', 'Projekt anlegen')
    expect($('.db.leer0')!.textContent).toContain('Wo soll Forge bauen?')
    expect(anlegen().hasAttribute('disabled')).toBe(true)
    await klick(mit('.dlg .da button', 'Neuen Ordner anlegen'))
    expect($('.dz .sub')!.textContent).toBe('C:\\Projekte\\neues-projekt · neu')
    expect(anlegen().hasAttribute('disabled')).toBe(true)
    await tippe($('.dlg .nf input'), 'Mein: Shop')
    expect($('.dz .sub')!.textContent).toBe('C:\\Projekte\\Mein- Shop · neu')
    await klick(mit('.dlg .fp', 'Weiteren Ordner hinzufügen'))
    await warte()
    await klick(mit('.ow .oz', 'design-system'))
    await klick(mit('.of2 button', 'Hinzufügen'))
    await warte()
    expect($$('.dz .rolle').map((e) => e.textContent)).toEqual(['Hier wird gebaut', 'Nur lesen'])
    await klick($$('.dz .rolle')[1]!)
    await klick(mit('[role^="menuitem"]', 'Darf ändern'))
    expect($$('.dz .rolle')[1]!.textContent).toBe('Darf ändern')
    // Escape schliesst erst das kleine Fenster darueber, dann das Projektfenster
    await klick(mit('.dlg .fp', 'Weiteren'))
    await taste(document.body, 'Escape')
    expect($('.ow')).toBeNull()
    expect($('.dlg')).not.toBeNull()
    await klick(anlegen())
    await warte(80)
    expect($('.dlg')).toBeNull()
    expect(getState().draftCwd).toBe('C:\\Projekte\\Mein- Shop')
    expect(bereich()).toMatchObject({ name: 'Mein: Shop', folders: [{ main: true }, { name: 'design-system', access: 'aendern' }] })
  })
  it('„Ordner verwalten“ zeigt den Stand und speichert mit Rückgängig; Name folgt dem ersten Ordner, bis man selbst tippt', async () => {
    await act(async () => { projektFenster(W); await new Promise((r) => setTimeout(r, 40)) })
    expect(($('.dlg .nf input') as HTMLInputElement).value).toBe('wetter-app')
    await tippe($('.dlg .nf input'), 'Wetter')
    await klick(mit('.dlg .df button', 'Fertig'))
    await warte(80)
    expect(bereich().name).toBe('Wetter')
    expect(getState().toasts.at(-1)!.action?.label).toBe('Rückgängig')
    await act(async () => { projektFenster(); await new Promise((r) => setTimeout(r, 40)) })
    await klick(mit('.dlg .da button', 'Ordner hinzufügen'))
    await warte()
    await klick(mit('.ow .oz', 'wetter-server'))
    await klick(mit('.of2 button', 'Hinzufügen'))
    await warte()
    expect(($('.dlg .nf input') as HTMLInputElement).value).toBe('wetter-server')
  })
})

describe('Dateibaum und Datei-Ansicht', () => {
  const baum = async (): Promise<void> => { await act(async () => { await dazu([{ path: D }]); openPanel('vorschau'); toggleTree(true) }); await bis(() => $$('.oi .wz').length === 2 && $$('.oi .or').some((x) => x.textContent === 'src')) }
  it('eine Wurzel je Ordner, Schloss bei „Nur lesen“, lazy; Klick zeigt die Datei, ✕ führt zurück', async () => {
    await baum()
    expect($$('.oi .wz').map((e) => e.textContent)).toEqual(['wetter-app', 'design-system'])
    expect($$('.oi .wz .schl')).toHaveLength(1)
    // „src“ steht beim ersten Ansehen offen, alles andere liest Forge erst beim Aufklappen
    await bis(() => $('.oi [data-f="src/zeit.ts"]'))
    expect($('.oi [data-f="design-system/bausteine/knopf.css"]')).toBeNull()
    await klick(mit('.oi .or', 'bausteine'))
    await bis(() => $('.oi [data-f="design-system/bausteine/knopf.css"]'))
    await klick(mit('.oi .or', 'src'))
    await bis(() => mit('.oi .or', 'src').getAttribute('aria-expanded') === 'false')
    await klick(mit('.oi .or', 'src'))
    await bis(() => $('.oi [data-f="src/zeit.ts"]'))
    await klick($('.oi [data-f="src/zeit.ts"]'))
    await bis(() => $$('.datei .dif > div').length)
    expect($('.datei .pf')!.textContent).toBe('src/zeit.ts')
    expect($$('.datei .dif > div')).toHaveLength(9)
    expect($('.oi [data-f="src/zeit.ts"]')!.className).toContain('on')
    await klick($('.datei [aria-label="Datei schließen"]'))
    expect($('.datei')).toBeNull()
    expect(getState().panel).toBe('vorschau')
  })
  it('Suche über alle Ordner markiert, Escape leert; Tastatur: Pfeile und Enter', async () => {
    await baum()
    await tippe($('.oi .find input'), 'css')
    await bis(() => $('.oi mark'))
    expect($$('.oi [data-f]').map((e) => e.dataset.f)).toEqual(['src/anzeige.css', 'design-system/bausteine/hinweis.css', 'design-system/bausteine/knopf.css', 'design-system/farben.css', 'design-system/schrift.css'])
    expect($('.oi mark')!.textContent).toBe('css')
    await tippe($('.oi .find input'), 'gibtsnicht')
    await bis(() => $('.oi .ol')?.textContent === 'Keine Datei gefunden.')
    expect($('.oi .ol')!.textContent).toBe('Keine Datei gefunden.')
    await taste($('.oi .find input'), 'Escape')
    expect(($('.oi .find input') as HTMLInputElement).value).toBe('')
    const [wurzel] = $$('.oi .wz')
    await act(async () => wurzel!.focus())
    await taste(document.activeElement, 'ArrowDown')
    expect(document.activeElement!.textContent).toBe('src')
    await taste(document.activeElement, 'ArrowDown')
    await taste(document.activeElement, 'ArrowDown')
    expect((document.activeElement as HTMLElement).dataset.f).toBe('src/anzeige.css')
    await taste(document.activeElement, 'ArrowLeft')
    expect(document.activeElement!.textContent).toBe('src')
    await taste(document.activeElement, 'ArrowLeft')
    expect(document.activeElement!.getAttribute('aria-expanded')).toBe('false')
    await taste(document.activeElement, 'ArrowRight')
    expect(document.activeElement!.getAttribute('aria-expanded')).toBe('true')
  })
  it('Rechtsklick auf Datei: dieselben Punkte wie in der Vorlage; Rechtsklick auf Wurzel ändert das Recht', async () => {
    await baum()
    await act(async () => { mit('.oi .or', 'package.json').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 9, clientY: 9 })); await new Promise((r) => setTimeout(r, 30)) })
    expect($$('.file-ctx-menu [role^="menuitem"]').map((e) => e.textContent)).toEqual(['Öffnen', 'In die Nachricht einfügen@', 'Pfad kopieren', 'Im Explorer zeigen', 'Weiteres'])
    await klick(mit('.file-ctx-menu [role^="menuitem"]', 'In die Nachricht'))
    expect(($('.composer textarea') as HTMLTextAreaElement).value).toContain('@package.json')
    await act(async () => { mit('.oi .wz', 'design-system').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 9, clientY: 9 })) })
    await klick(mit('.ordner-menue [role^="menuitem"]', 'Aus dem Projekt nehmen'))
    await warte()
    expect($$('.oi .wz')).toHaveLength(0) // nur noch ein Ordner: keine Wurzelzeile
    expect(getState().toasts.at(-1)!.text).toBe('design-system ist nicht mehr dabei. Der Ordner selbst bleibt, wie er ist.')
  })
})

describe('Lebenszeichen und Änderungen im Baum', () => {
  it('die Datei, an der Forge arbeitet, leuchtet; bei geschlossenem Ordner der Ordner; geänderte Dateien haben Zahlen, geschlossene Ordner einen Punkt', async () => {
    const api = getApi()
    const s = await api.sessions.create({ cwd: W, mode: 'auto' })
    const alt = api.changes.get
    api.changes.get = async (runId) => ({ runId, sessionId: s.id, cwd: W, canUndo: true, changes: [{ path: 'src/zeit.ts', kind: 'modified', backedUp: true, added: 14, removed: 8 } as never] })
    await act(async () => {
      setStateForTests({ session: { ...s, runRecords: { l1: { status: 'success', endedAt: 1, added: 14, removed: 8 } } }, draftCwd: null })
      openPanel('vorschau'); toggleTree(true)
    })
    const src = (): HTMLElement => mit('.oi .or', 'src')
    await bis(() => $('.oi [data-f="src/zeit.ts"]'))
    await klick(src()) // zuklappen: jetzt meldet der Ordner fuer seine Dateien
    await bis(() => src().querySelector('.gp'))
    expect(src().querySelector('.gp')).not.toBeNull()
    await act(async () => { setStateForTests({ activeRunId: 'l2', liveStep: { name: 'edit_file', path: 'src/zeit.ts' } }) })
    expect(src().className).toContain('lv')
    await klick(src())
    await bis(() => $('.oi [data-f="src/zeit.ts"] .plusminus'))
    expect(src().className).not.toContain('lv')
    const z = $('.oi [data-f="src/zeit.ts"]')!
    expect(z.className).toContain('lv')
    expect(z.querySelector('.plusminus')!.textContent).toContain('14')
    await act(async () => { setStateForTests({ activeRunId: null, liveStep: null }) })
    expect($$('.oi .lv')).toHaveLength(0)
    api.changes.get = alt
  })
  it('Bilder, Binäres und Verschwundenes stehen klar da', async () => {
    const t = getApi().tree!
    const alt = t.view
    for (const [a, sel, text] of [[{ kind: 'bild', dataUrl: 'data:image/png;base64,AA==' }, '.datei-bild img', ''], [{ kind: 'binaer' }, '.dv', 'keine Textdatei'], [{ kind: 'weg' }, '.dv', 'gibt es hier nicht mehr']] as const) {
      t.view = async () => ({ path: 'x', abs: 'x', size: 2048, ...a })
      await act(async () => { setStateForTests({ preview: { path: `x-${a.kind}`, content: '', language: '' } }); openPanel('datei') })
      await bis(() => $(`.datei ${sel}`)?.textContent?.includes(text))
      expect($(`.datei ${sel}`)!.textContent).toContain(text)
    }
    t.view = alt
  })
})

describe('Nachricht und Rückfrage', () => {
  it('„@“ öffnet denselben Baum, tippen sucht, Enter fügt ein', async () => {
    const ta = $('.composer textarea') as HTMLTextAreaElement
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, '@'); ta.setSelectionRange(1, 1); ta.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 120)) })
    expect($('.pick .baum')).not.toBeNull()
    await tippe($('.pick input'), 'verlauf')
    await warte(220)
    await taste($('.pick input'), 'Enter')
    expect(ta.value).toMatch(/^@src\/verlauf\.ts |^@test\/verlauf/)
    expect($('.pick')).toBeNull()
  })
  it('„@“ findet auch Stellen im Code: eigene Überschrift, Art, Zeile; eingefügt wird die Datei mit dem Namen', async () => {
    const api = getApi().files2!, echt = api.suggest
    api.suggest = async (o) => (o.query.startsWith('runden') ? [{ path: 'src/zahl.ts', name: 'zahl.ts', symbol: { name: 'rundenAuf', kind: 'function', line: 17 } }] : echt(o)) as never
    try {
      await act(async () => { await openSession(getState().sessions[0]!.id) }) // Stellen kommen aus dem Projekt eines Chats
      await bis(() => $('.composer textarea'))
      const ta = $('.composer textarea') as HTMLTextAreaElement
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, 'Sieh @'); ta.setSelectionRange(6, 6); ta.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 120)) })
      await tippe($('.pick input'), 'runden')
      await bis(() => $('.pick [data-symbol]'))
      expect($('.pick .ow-kopf')!.textContent).toBe('Im Code')
      const z = $('.pick [data-symbol="rundenAuf"]')!
      expect(z.textContent).toBe('rundenAufFunktion')
      expect(z.title).toContain('src/zahl.ts, Zeile 17')
      await taste($('.pick input'), 'Enter')
      expect(ta.value).toContain('src/zahl.ts'); expect(ta.value).toContain('rundenAuf')
      expect($('.pick')).toBeNull()
    } finally { api.suggest = echt }
  })
  it('Rückfrage nach dem Ordner: ein Klick antwortet, der Ordner ist dabei, derselbe Auftrag läuft weiter', async () => {
    await act(async () => { await send('Nimm die Farben aus unserem design-system.'); await new Promise((r) => setTimeout(r, 60)) })
    await vi.waitFor(async () => { await warte(50); expect($('.ordner-frage')).not.toBeNull() }, 4000)
    expect($('.ordner-frage .aq')!.textContent).toBe('Darf Forge in den Ordner „design-system“ schauen?')
    expect($('.ordner-frage .pfad')!.textContent).toBe(D)
    expect($$('.ordner-frage .ao').map((e) => e.firstChild!.textContent)).toEqual(['Ja, nur lesen', 'Ja, und dort auch ändern', 'Nein'])
    await taste($('.ordner-frage'), '1')
    await vi.waitFor(async () => { await warte(50); expect(getState().activeRunId).toBeNull() }, 6000)
    expect($('.ordner-frage')).toBeNull()
    expect(bereich().folders.map((f) => [f.name, f.access])).toEqual([['wetter-app', 'aendern'], ['design-system', 'lesen']])
    expect($('.ob b')!.textContent).toBe('+1')
    expect(getState().toasts.some((t) => t.text === 'design-system ist dabei. Kostet keine Token.')).toBe(true)
  })
})

describe('Rechenregeln', () => {
  const f: FolderInfo[] = [{ name: 'app', path: 'C:\\P\\app', access: 'aendern', main: true }, { name: 'ds', path: 'C:\\P\\ds', access: 'lesen' }]
  it('Stelle zu Pfad und zurück', () => {
    expect(stelleVon(f, 'src/a.ts')).toEqual({ i: 0, rel: 'src/a.ts' })
    expect(stelleVon(f, 'DS\\x.css')).toEqual({ i: 1, rel: 'x.css' })
    expect(stelleVon(f, 'c:\\p\\DS\\tief\\x.css')).toEqual({ i: 1, rel: 'tief/x.css' })
    expect(stelleVon(f, 'C:\\P\\app2\\x')).toBeNull()
    expect(stelleVon(f, '../x')).toBeNull()
    expect(zeigePfad(f[1]!, 'x.css')).toBe('ds/x.css')
    expect(eltern('a/b/c.ts')).toEqual(['a', 'a/b'])
    expect([erwaehnung('a/b.ts'), erwaehnung('Meine Datei.txt')]).toEqual(['@a/b.ts', '„Meine Datei.txt“'])
  })
  it('mehrzeilige Hervorhebung bleibt je Zeile gültig; langer Text: nur der sichtbare Ausschnitt', () => {
    expect(zeilenHtml('<span class="c">/* a\nb */</span>\nx')).toEqual(['<span class="c">/* a</span>', '<span class="c">b */</span>', 'x'])
    expect(ausschnitt(20_000, 600, 20, 100_000)).toEqual([960, 1070])
  })
  it('geänderte Zeilen summieren sich über die Läufe, der jüngste Lauf zählt für „Änderungen“', () => {
    const m = summiere([{ runId: 'a', changes: [{ path: 'x.ts', kind: 'modified', backedUp: true, added: 3, removed: 1 } as never] }, { runId: 'b', changes: [{ path: 'x.ts', kind: 'modified', backedUp: true, added: 2, removed: 0 } as never, { path: 'bild.png', kind: 'created', backedUp: true }] }])
    expect(m.get('x.ts')).toEqual({ plus: 5, minus: 1, runId: 'b' })
    expect(m.get('bild.png')).toEqual({ runId: 'b' })
  })
})
