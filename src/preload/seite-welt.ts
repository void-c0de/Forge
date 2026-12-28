// Was die fremde Seite in der Vorschau vorfindet, bevor ihr erstes Skript laeuft: prompt und print gehen als Text an Forge (Electron wuerfe sonst
// einen Fehler bzw. oeffnete das Druckfenster des Systems), window.close tut nichts, und die Konsole nimmt nur so viele Zeilen je Sekunde an,
// wie Forge nebenbei vertraegt - jede geht einzeln durch den Hauptprozess, eine Endlosschleife legte ihn sonst lahm.
// Die Funktion wird als Text in die Welt der Seite gebracht (executeInMainWorld): sie darf nichts von ausserhalb benutzen.

/** frage null = prompt bleibt, wie es ist. kopieren gibt es nur fuers Handy: Was die Seite kopiert, geht dann dorthin statt in die Zwischenablage dieses PCs. false = ging nicht. */
export function richteEin(frage: ((text: string, vorgabe: string) => string | null) | null, drucken: () => void, kopieren?: (text: string) => boolean): void {
  /** Zeilen je Sekunde; Fehler haben ihren eigenen Topf, damit sie im Laerm nicht untergehen. */
  const MAX = 100
  const jetzt = performance.now.bind(performance)
  const rufe = Reflect.apply
  const topf = (): (() => boolean) => { let seit = 0; let n = 0; return () => { const t = jetzt(); if (t - seit >= 1000) { seit = t; n = 0 } return ++n <= MAX } }
  const darf = topf()
  const darfFehler = topf()
  const text = (v: unknown): string => String(v ?? '')
  const leise = (): void => undefined
  const fertig = new WeakSet<object>()

  const leiser = (c: Record<string, unknown>): void => {
    for (const k of ['log', 'info', 'debug', 'warn', 'dir', 'dirxml', 'table', 'trace', 'group', 'groupCollapsed', 'count', 'countReset', 'time', 'timeLog', 'timeEnd']) {
      const alt = c[k]
      if (typeof alt === 'function') c[k] = { [k]: (...a: unknown[]): unknown => (darf() ? rufe(alt, c, a) : undefined) }[k]
    }
    // Bei Fehlern zeigt der Reiter Datei und Zeile. Eine Huelle stuende dort selbst als Fundort, darum wird nur beim Zugriff getauscht.
    for (const k of ['error', 'assert']) {
      const alt = c[k]
      if (typeof alt !== 'function') continue
      let wert: unknown = alt
      Object.defineProperty(c, k, { configurable: true, enumerable: true, get: () => (wert === alt && !darfFehler() ? leise : wert), set: (v: unknown) => { wert = v } })
    }
  }
  /** Kopieren wie im Browser (nur kurz nach einem Tippen): Die Seite kann den Text im Ereignis selbst bestimmen, sonst zaehlt, was markiert ist. */
  const kopiert = (dok: Document, was: 'copy' | 'cut', loesche: () => void): boolean => {
    const w = dok.defaultView
    if (!w || !w.navigator.userActivation.isActive) return false
    let e: Element | null = dok.activeElement
    while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement
    const daten = new w.DataTransfer()
    const selbst = !(e ?? dok).dispatchEvent(new w.ClipboardEvent(was, { bubbles: true, cancelable: true, composed: true, clipboardData: daten }))
    const f = e as HTMLTextAreaElement | null
    let t = selbst ? daten.getData('text/plain') : f && /^(INPUT|TEXTAREA)$/.test(f.tagName) ? (f.type === 'password' ? '' : text(f.value).slice(f.selectionStart ?? 0, f.selectionEnd ?? 0)) : text(w.getSelection())
    if (selbst && !t) t = text(new w.DOMParser().parseFromString(daten.getData('text/html'), 'text/html').body.textContent)
    if (!t) return selbst
    if (!kopieren!(t)) return false
    if (!selbst && was === 'cut') loesche()
    return true
  }
  const ablage = (w: Window & typeof globalThis): void => {
    const c = w.Clipboard?.prototype
    if (!c) return
    const darfKopieren = (t: string): void => { if (!w.navigator.userActivation.hasBeenActive || !kopieren!(t)) throw new w.DOMException('Write permission denied.', 'NotAllowedError') }
    const schreibe = c.write
    c.writeText = async function writeText(t: string): Promise<void> { darfKopieren(text(t)) }
    c.write = async function write(this: Clipboard, teile: ClipboardItem[]): Promise<void> {
      for (const x of teile) if (x.types.includes('text/plain')) { darfKopieren(await (await x.getType('text/plain')).text()); return }
      return rufe(schreibe, this, [teile]) as Promise<void>
    }
  }
  const richte = (w: Window & typeof globalThis): void => {
    fertig.add(w)
    if (kopieren) ablage(w)
    if (frage) w.prompt = function prompt(t?: string, v?: string): string | null { return frage(text(t), text(v)) }
    w.print = function print(): void { drucken() }
    w.close = function close(): void { /* Electron entlüde sonst die ganze Vorschau */ }
    leiser(w.console as unknown as Record<string, unknown>)
    const dok = w.Document.prototype
    const befehl = dok.execCommand
    if (typeof befehl === 'function') dok.execCommand = function execCommand(this: Document, name: string, ...rest: unknown[]): boolean {
      const was = text(name).toLowerCase()
      if (was === 'print') { drucken(); return true }
      if (kopieren && (was === 'copy' || was === 'cut')) return kopiert(this, was, () => void rufe(befehl, this, ['delete']))
      return rufe(befehl, this, [name, ...rest]) as boolean
    }
    // Ein leerer Rahmen, den die Seite selbst baut und fuellt (ueblich, um nur einen Teil zu drucken), bekommt kein eigenes Skript von
    // Electron: hier eingerichtet, sobald die Seite nach ihm greift
    const rahmen = w.HTMLIFrameElement?.prototype
    for (const k of ['contentWindow', 'contentDocument'] as const) {
      const d = rahmen && Object.getOwnPropertyDescriptor(rahmen, k)
      if (!d?.get) continue
      const hole = d.get
      Object.defineProperty(rahmen, k, { ...d, get(this: HTMLIFrameElement): unknown {
        const r = rufe(hole, this, []) as unknown
        try {
          const innen = (k === 'contentWindow' ? r : (r as Document | null)?.defaultView) as (Window & typeof globalThis) | null | undefined
          if (innen && !fertig.has(innen) && innen.location.href === 'about:blank') richte(innen)
        } catch { /* Seite von woanders: gehört nicht dazu */ }
        return r
      } })
    }
  }
  richte(window)
}
