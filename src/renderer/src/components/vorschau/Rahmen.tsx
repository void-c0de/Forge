// Die Seite in der Vorschau. In Forge ein <webview> (eigener Prozess, eigene Sitzung - was er darf, bestimmt main/preview-guard.ts), in der
// Entwicklung im Browser ein gewoehnlicher Rahmen mit einer erfundenen Seite. Beide sprechen ueber dieselbe Bruecke mit dem Zeige-Skript.
import React, { useEffect, useRef, useState } from 'react'
import { SEITE_PARTITION } from '../../../../core/vorschau-types'
import type { Bruecke } from '../../lib/bruecke'
import type { Frage } from '../../lib/zeiger'
import { vorschauApi, vorschauStand } from '../../state/vorschau'

export interface Gast { schicke: (f: Frage) => void; neuLaden: () => void }
export interface RahmenProps {
  url: string
  bruecke: Bruecke
  gast: React.RefObject<Gast | null>
  /** Seite ist da bzw. gewechselt: ihre jetzige Adresse */
  onSeite: (url: string) => void
  onFehlt: (grund: string | null) => void
  onFehler: (text: string) => void
  onFokus: () => void
}
type WebviewEl = HTMLElement & { send(kanal: string, ...a: unknown[]): Promise<void>; reload(): void; getURL(): string }
type Ereignis = Event & { url?: string; isMainFrame?: boolean; errorCode?: number; validatedURL?: string; level?: number | string; message?: string; line?: number; sourceId?: string; channel?: string; args?: unknown[] }

const FEHLER: Record<number, string> = { '-102': 'Der Entwicklungsserver läuft gerade nicht.', '-7': 'Die Seite antwortet nicht.', '-118': 'Die Seite antwortet nicht.', '-105': 'Diese Adresse gibt es nicht.', '-20': 'Diese Adresse gehört nicht zu diesem PC.', '-324': 'Der Server hat nichts geantwortet.' }

function Webview({ url, bruecke, gast, onSeite, onFehlt, onFehler, onFokus, nochmal }: RahmenProps & { nochmal: () => void }): React.JSX.Element {
  const ref = useRef<HTMLElement>(null)
  const rufe = useRef({ onSeite, onFehlt, onFehler, onFokus })
  rufe.current = { onSeite, onFehlt, onFehler, onFokus }
  // React setzt die Adresse nur beim Aufbau; danach wechselt sie hier (sonst laedt ein neues Zeichnen die Seite neu)
  const start = useRef(url)
  useEffect(() => { const el = ref.current; if (el && el.getAttribute('src') !== url) { bruecke.weg(); el.setAttribute('src', url) } }, [url, bruecke])
  useEffect(() => {
    const el = ref.current as WebviewEl | null
    if (!el) return
    let da = false
    let weg = false
    gast.current = {
      schicke: (f) => { if (da) void el.send('frage', f).catch(() => undefined) },
      neuLaden: () => { try { if (weg) nochmal(); else if (da) el.reload(); else el.setAttribute('src', el.getAttribute('src') ?? '') } catch { /* wird gerade abgebaut */ } }
    }
    const h: Record<string, (e: Ereignis) => void> = {
      'dom-ready': () => { da = true },
      'did-start-navigation': (e) => { if (e.isMainFrame && !(e as unknown as { isInPlace?: boolean }).isInPlace) bruecke.weg() },
      'did-navigate': (e) => { rufe.current.onFehlt(null); rufe.current.onSeite(e.url ?? url) },
      'did-navigate-in-page': (e) => { if (e.isMainFrame) rufe.current.onSeite(e.url ?? url) },
      'did-fail-load': (e) => { if (e.isMainFrame !== false && e.errorCode !== -3) rufe.current.onFehlt(FEHLER[e.errorCode ?? 0] ?? 'Die Seite lässt sich gerade nicht laden.') },
      'render-process-gone': () => {
        const h = vorschauStand().haengt
        bruecke.weg()
        if (h !== 'geholt') rufe.current.onFehlt(h === 'beendet' ? 'Die Seite hat nicht mehr geantwortet und wurde beendet.' : h === 'laerm' ? 'Die Seite hat ohne Pause in die Konsole geschrieben und wurde beendet.' : 'Die Seite ist abgestürzt.')
      },
      // Die Seite hat sich selbst geschlossen (window.close auf Umwegen): das Element ist dann leer, „Neu laden“ baut es neu auf
      destroyed: () => { weg = true; da = false; bruecke.weg(); rufe.current.onFehlt('Die Seite hat sich geschlossen.') },
      'console-message': (e) => { if ((e.level === 'error' || Number(e.level) >= 3) && e.message && !/^ResizeObserver loop /.test(e.message)) rufe.current.onFehler(`${e.message}${e.sourceId ? ` (${e.sourceId.replace(/[?#].*$/, '').split('/').pop() || 'Seite'}${e.line ? `:${e.line}` : ''})` : ''}`) },
      'ipc-message': (e) => { if (e.channel === 'zeiger') bruecke.empfange(e.args?.[0]) },
      focus: () => rufe.current.onFokus()
    }
    for (const [k, f] of Object.entries(h)) el.addEventListener(k, f as EventListener)
    return () => { for (const [k, f] of Object.entries(h)) el.removeEventListener(k, f as EventListener); bruecke.weg(); gast.current = null }
  }, [bruecke, gast]) // eslint-disable-line react-hooks/exhaustive-deps
  return <webview ref={ref as never} className="pv-seite" src={start.current} partition={SEITE_PARTITION} />
}

/** Nur Entwicklung im Browser: erfundene Seite (state/mockVorschau.ts) in einem Rahmen desselben Ursprungs. */
function ProbeRahmen({ url, bruecke, gast, onSeite, onFokus }: RahmenProps): React.JSX.Element {
  const ref = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    let ende: (() => void) | undefined
    let weg = false
    const el = ref.current!
    const lade = (): void => {
      void import('../../lib/zeiger').then(({ starteZeiger }) => {
        const win = el.contentWindow
        if (weg || !win?.document.body) return
        ende?.()
        const z = starteZeiger(win, (m) => bruecke.empfange(m))
        ende = z.ende
        gast.current = { schicke: z.frage, neuLaden: () => win.location.reload() }
        win.addEventListener('focus', onFokus)
        onSeite(url)
        bruecke.empfange({ k: 'bereit', vw: win.innerWidth, vh: win.innerHeight })
      })
    }
    el.addEventListener('load', lade)
    return () => { weg = true; ende?.(); el.removeEventListener('load', lade); bruecke.weg() }
  }, [url]) // eslint-disable-line react-hooks/exhaustive-deps
  const html = (vorschauApi() as unknown as { probe?: (url: string) => string }).probe?.(url) ?? ''
  return <iframe ref={ref} className="pv-seite" title="Vorschau" srcDoc={html} />
}

export default function Rahmen(p: RahmenProps): React.JSX.Element {
  const [nr, setNr] = useState(0)
  return vorschauApi()?.art === 'webview' ? <Webview key={nr} {...p} nochmal={() => setNr((n) => n + 1)} /> : <ProbeRahmen {...p} />
}
