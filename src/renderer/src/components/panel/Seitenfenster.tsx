// Seitenfenster rechts: ein Fenster mit vier festen Reitern (Vorschau, Änderungen, Analyse, Hintergrund), dazu Terminal, Dateien und Web,
// sobald man sie oeffnet. Rechts in der Reiterzeile der Ordner-Knopf: Der Dateibaum faehrt als Spalte neben den Inhalt oder, wenn es zu
// eng ist, darueber. Ab 1180 px Fensterbreite schiebt es den Chat, darunter liegt es darueber und hat ein ✕.
// Vorbild: pan/weit/ord/griff in docs/design/quelle/logik.js; Zustand in state/layout.ts, Breiten in lib/resize.ts.
import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { HAUPT_REITER, ZUSATZ_REITER, closePanel, closeTab, getState, openPanel, setPanelSize, toggleTree, useStore, type PanelTab } from '../../state/store'
import { BAUM_B, CHAT_MIN, DRAWER_AB, PANEL_LIMITS, PANEL_MIN, PANEL_ZU, UEBER_AB, loadPanelSize, panelMass, savePanelSize, setCssPx } from '../../lib/resize'
import { GLEITEN, Gleiten } from '../../lib/gleiten'
import { bindingsOf, kurzTaste } from '../../lib/shortcuts'
import { Icon } from '../ui/Icon'
import { vorschauStand } from '../../state/vorschau'
import { IconButton } from '../ui/Button'
import { Griff } from '../ui/Griff'
import { OrdnerSymbol } from '../ui/Ordner'

const INHALT: Record<PanelTab, React.LazyExoticComponent<() => React.JSX.Element | null>> = {
  vorschau: lazy(() => import('./Vorschau')), aenderungen: lazy(() => import('./Aenderungen')), analyse: lazy(() => import('./Analyse')), hintergrund: lazy(() => import('./Hintergrund')),
  datei: lazy(() => import('./Datei')), terminal: lazy(() => import('./Terminal')), files: lazy(() => import('./Dateien')), web: lazy(() => import('./Web'))
}
const Dateibaum = lazy(() => import('./Dateibaum'))
/** So lange gleitet das Fenster; danach ist der Inhalt weg (ein geschlossenes Fenster rechnet nichts). */
const GLEITEN_MS = GLEITEN.duration + 10
/** So lange bleibt die Seite der Vorschau nach dem Wechsel noch da (angehalten, siehe Vorschau.tsx), dann wird sie entladen. */
export const VORSCHAU_HALTEN_MS = 60_000

/** Vorschau im Hintergrund halten: Wer kurz in einen anderen Reiter schaut, findet die Seite so vor, wie er sie verlassen hat. */
function useVorschauHalten(offen: boolean): boolean {
  const chat = useStore((s) => s.session?.id ?? null)
  const [fuer, setFuer] = useState<string | null | false>(offen ? chat : false)
  useEffect(() => {
    if (offen) { setFuer(chat); return }
    if (!vorschauStand().ziel) { setFuer(false); return }
    const t = setTimeout(() => setFuer(false), VORSCHAU_HALTEN_MS)
    return () => clearTimeout(t)
  }, [offen, chat])
  return offen || (fuer !== false && fuer === chat)
}

/** Fensterbreite; meldet sich nur bei Aenderung. */
function useFensterBreite(): number {
  const [b, setB] = useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth))
  useEffect(() => {
    const h = (): void => setB(window.innerWidth)
    h()
    window.addEventListener('resize', h)
    return () => window.removeEventListener('resize', h)
  }, [])
  return b
}

export default function Seitenfenster(): React.JSX.Element {
  const panel = useStore((s) => s.panel)
  const last = useStore((s) => s.panelLast)
  const extra = useStore((s) => s.extraTabs)
  const tree = useStore((s) => s.tree)
  const zu = useStore((s) => s.sidebarCollapsed)
  const sizes = useStore((s) => s.settings.ui.panelSizes)
  const fenster = useFensterBreite()
  const ref = useRef<HTMLElement>(null)

  // Beim Einfahren bleibt der Inhalt stehen, bis das Fenster draussen ist
  const [gezeigt, setGezeigt] = useState<PanelTab | null>(panel)
  useEffect(() => {
    if (panel) { setGezeigt(panel); return }
    const t = setTimeout(() => setGezeigt(null), GLEITEN_MS)
    return () => clearTimeout(t)
  }, [panel])
  const tab = panel ?? gezeigt
  const halten = useVorschauHalten(tab === 'vorschau')

  const breit = tab === 'vorschau' || tab === 'datei' || tree
  const art = breit ? 'preview' as const : 'sidePanel' as const
  const gemerkt = sizes?.[art] ?? (loadPanelSize(PANEL_LIMITS[art]) || undefined)
  const leiste = fenster <= DRAWER_AB || zu ? 0 : sizes?.sidebar ?? loadPanelSize(PANEL_LIMITS.sidebar)
  const { w, baumUeber } = panelMass({ fenster, leiste, breit, baum: tree, gemerkt: gemerkt === PANEL_LIMITS[art].def ? undefined : gemerkt })
  const schiebt = fenster >= UEBER_AB
  // Reiter bei schmalem Fenster ins Bild holen
  useEffect(() => { ref.current?.querySelector('.ts [aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) }, [tab])

  const Inhalt = tab && tab !== 'vorschau' ? INHALT[tab] : null
  const vorschau = useMemo(() => { const V = INHALT.vorschau; return halten ? <Suspense fallback={null}><V /></Suspense> : null }, [halten])
  const inhalt = useMemo(() => (Inhalt ? <Suspense fallback={null}><Inhalt /></Suspense> : null), [Inhalt])
  // Der Baum bleibt beim Zuklappen noch kurz stehen, damit er hinausgleiten kann
  const [baumDa, setBaumDa] = useState(tree)
  useEffect(() => {
    if (tree) { setBaumDa(true); return }
    const t = setTimeout(() => setBaumDa(false), GLEITEN_MS)
    return () => clearTimeout(t)
  }, [tree])

  const setze = (px: number): void => {
    ref.current?.style.setProperty('--pw', `${px}px`)
    if (schiebt) setCssPx('--pan-w', px)
  }
  const merkUhr = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const merke = (px: number | undefined): void => { clearTimeout(merkUhr.current); savePanelSize(PANEL_LIMITS[art], px ?? PANEL_LIMITS[art].def); setPanelSize(art, px) }
  const zieht = (an: boolean): void => {
    document.documentElement.toggleAttribute('data-zieht', an)
    // erst nach dem Loslassen merken: wird dabei eingeklappt (schliess), gilt weiter die Breite von vorher
    if (!an) merkUhr.current = setTimeout(() => { if (ref.current) merke(ref.current.offsetWidth) }, 0)
  }
  const norm = (): void => {
    merke(undefined)
    setze(panelMass({ fenster, leiste, breit, baum: tree }).w)
  }
  // Beim Ziehen steht die Breite nur am Element, React kennt sie nicht: nach jedem Zeichnen angleichen (nicht waehrend es hinausgleitet)
  useLayoutEffect(() => { if (panel && !document.documentElement.hasAttribute('data-zieht')) ref.current?.style.setProperty('--pw', `${w}px`) })
  const alleReiter = [...HAUPT_REITER, ...ZUSATZ_REITER.filter((z) => extra.includes(z.id))]
  const taste = kurzTaste(bindingsOf(getState().settings.ui.shortcuts).tree)
  const ordner = `Ordner ${tree ? 'zuklappen' : 'aufklappen'}`

  const wechseln = (e: React.KeyboardEvent): void => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!d) return
    e.preventDefault()
    const i = alleReiter.findIndex((r) => r.id === (tab === 'datei' ? last : tab))
    const n = alleReiter[(i + d + alleReiter.length) % alleReiter.length]
    openPanel(n.id)
    ref.current?.querySelector<HTMLElement>(`[data-tab="${n.id}"]`)?.focus()
  }

  return (
    <aside ref={ref} className={`pan${panel ? '' : ' zu'}${schiebt ? '' : ' ueber'}`} style={{ '--pw': `${w}px`, '--baum': `${BAUM_B}px` } as React.CSSProperties} aria-label="Seitenfenster" aria-hidden={panel ? undefined : true}>
      <Gleiten stand={`${zu}|${!!panel}|${panel ? breit : ''}`} panW={panel && schiebt ? w : 0} />
      {(tab || halten) && (
        <>
          {tab && <Griff name="Seitenfenster" kante="links" ist={() => ref.current?.offsetWidth ?? w} min={tree && !baumUeber ? 540 : PANEL_MIN}
            max={() => (schiebt ? window.innerWidth - (document.querySelector<HTMLElement>('.app.slim') ? 0 : document.querySelector<HTMLElement>('.side')?.offsetWidth ?? 0) - CHAT_MIN : window.innerWidth - 40)}
            zuUnter={PANEL_ZU} setze={setze} norm={norm} zieht={zieht} flaeche={() => ref.current} schliess={() => { clearTimeout(merkUhr.current); closePanel() }} />}
          <div className="pi">
            {tab && <div className="pan-kopf">
              <div className="ts" role="tablist" aria-label="Seitenfenster" onKeyDown={wechseln}
                onWheel={(e) => { if (e.deltaY && !e.deltaX) e.currentTarget.scrollLeft += e.deltaY }}>
                {alleReiter.map((r) => {
                  const an = r.id === tab
                  const weg = ZUSATZ_REITER.find((z) => z.id === r.id)?.id
                  return (
                    <span key={r.id} className={`t-huelle${weg ? ' zusatz' : ''}`} role="presentation">
                      <button type="button" role="tab" className="t" data-tab={r.id} aria-selected={an} tabIndex={an || (tab === 'datei' && r.id === last) ? 0 : -1} onClick={() => openPanel(r.id)}>{r.label}</button>
                      {weg && <button type="button" className="t-x" tabIndex={-1} aria-label={`Reiter ${r.label} schließen`} title="Reiter schließen" onClick={() => closeTab(weg)}><Icon name="x" size={12} /></button>}
                    </span>
                  )
                })}
              </div>
              <button type="button" className="icon-btn ob2" aria-expanded={tree} aria-label={ordner} title={`${ordner}${taste ? ` (${taste})` : ''}`} onClick={() => toggleTree()}><OrdnerSymbol offen={tree} /></button>
              {!schiebt && <IconButton icon="x" label="Seitenfenster schließen" onClick={closePanel} />}
            </div>}
            <div className={`pan-inhalt${tree && !baumUeber ? ' mit-baum' : ''}`} role="tabpanel">
              {vorschau && <div className="pan-vorschau" hidden={tab !== 'vorschau'}>{vorschau}</div>}
              {inhalt}
            </div>
            {tab && <div className={`ord${tree ? '' : ' zu'}${baumUeber ? ' over' : ''}`}><div className="oi">{(tree || baumDa) && <Suspense fallback={null}><Dateibaum /></Suspense>}</div></div>}
          </div>
        </>
      )}
    </aside>
  )
}
