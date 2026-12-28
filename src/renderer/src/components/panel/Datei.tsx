// Inhalt im Seitenfenster: eine offene Datei (nur lesen). Zeilennummern, ruhige Hervorhebung, die von diesem Chat geänderten Zeilen grün; die
// Zahlen im Kopf führen zu „Änderungen“, ✕ zurück zum Reiter davor. Ändert sich die Datei, liest die Ansicht sie neu. Vorlage: dateiBau.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DateiAnsicht } from '../../../../core/ordner-types'
import { computeHunks } from '../../../../core/diff/hunks'
import { getApi } from '../../state/api'
import { closeFile, errText, toast, useStore } from '../../state/store'
import { treeApi, useBereich } from '../../state/ordner'
import { onWacht, wacheDatei } from '../../lib/baumwacht'
import { stelleVon, vollPfad, zeigePfad } from '../../lib/baum'
import { ausschnitt, groesse, zeilenHtml } from '../../lib/codezeilen'
import { useGeaendert } from '../../lib/geaendert'
import { escapeHtml, highlightFile } from '../../lib/markdown'
import { visibleControls } from '../../lib/exact'
import { parsePathRef } from '../../lib/paths'
import { IconButton } from '../ui/Button'
import { PlusMinus } from '../ui/Zahl'
import Markdown, { copyText } from '../Markdown'
import { HtmlPreview } from '../PreviewPane'
import { zeigeSeite } from '../../state/vorschau'
import { openChanges } from '../ChangesPanel'
import { dateiMenue } from '../FileContextMenu'

/** Bis zu dieser Größe wird hervorgehoben; längere Dateien stehen ohne Farben da (das Hervorheben hielte sonst das Fenster an). */
const FARBE_MAX = 300_000
const FENSTER_AB = 1500

export default function Datei(): React.JSX.Element | null {
  const roh = useStore((s) => s.preview?.path ?? '')
  const rev = useStore((s) => s.preview?.rev ?? 0)
  const session = useStore((s) => s.session?.id ?? null)
  const b = useBereich()
  const geaendert = useGeaendert()
  const ref = useMemo(() => parsePathRef(roh), [roh])
  const ort = useMemo(() => stelleVon(b.folders, ref.path), [b.folders, ref.path])
  const pfad = ort ? zeigePfad(b.folders[ort.i]!, ort.rel) : ref.path
  const abs = ort ? vollPfad(b.folders[ort.i]!, ort.rel) : ref.path
  const c = geaendert.get(pfad)
  const [a, setA] = useState<DateiAnsicht | null>(null)
  const [neu, setNeu] = useState<ReadonlySet<number>>(new Set())
  const [seite, setSeite] = useState(false)
  const scopeKey = JSON.stringify(b.scope)

  useEffect(() => { setSeite(false); setA(null) }, [pfad])
  useEffect(() => {
    const api = treeApi()
    if (!api || !b.scope || !ref.path) return
    const scope = b.scope
    let lebt = true
    let laeuft = false
    let nochmal = false
    const lies = async (): Promise<void> => {
      if (laeuft) { nochmal = true; return }
      laeuft = true
      try { const r = await api.view({ scope, path: ref.path }); if (lebt) setA((x) => (x && JSON.stringify(x) === JSON.stringify(r) ? x : r)) } catch (e) { if (lebt) setA({ path: pfad, abs, kind: 'nein', size: 0, reason: errText(e) }) }
      laeuft = false
      if (nochmal && lebt) { nochmal = false; void lies() }
    }
    void lies()
    wacheDatei(scope, ref.path)
    const ab = onWacht((e) => { if (e === 'frisch' || e.file) void lies() })
    return () => { lebt = false; ab(); wacheDatei(null, '') }
  }, [scopeKey, ref.path, rev]) // eslint-disable-line react-hooks/exhaustive-deps
  // Geänderte Zeilen: Stand vor dem Lauf gegen jetzt
  useEffect(() => {
    const cmp = getApi().changes.fileCompare
    if (!c || !cmp) { setNeu(new Set()); return }
    let lebt = true
    void cmp({ runId: c.runId, path: pfad }).then((r) => {
      if (!lebt || r.before === undefined || r.after === undefined) return
      setNeu(new Set(computeHunks(r.before, r.after).flatMap((h) => h.lines.flatMap((l) => (l.kind === '+' && l.newNo ? [l.newNo] : [])))))
    }).catch(() => undefined)
    return () => { lebt = false }
  }, [c, pfad, a?.text])

  if (!roh) return null
  const teile = pfad.split('/')
  const art = /\.(md|markdown)$/i.test(pfad) ? 'md' : /\.html?$/i.test(pfad) ? 'html' : null
  const kopiere = async (): Promise<void> => { toast(await copyText(a?.text ?? '') ? 'Inhalt kopiert' : 'Kopieren ging nicht – die Zwischenablage ist gesperrt.', 'info') }
  return (
    <div className="datei">
      <div className="dh">
        <span className="mono pf" title={abs} data-file-path={pfad}>{teile.length > 1 && <span className="dim">{teile.slice(0, -1).join('/')}/</span>}{teile.at(-1)}</span>
        {c && <button type="button" className="tb" aria-label="Änderungen in dieser Datei zeigen" title="Änderungen in dieser Datei zeigen" onClick={() => openChanges(c.runId)}>{c.plus !== undefined ? <PlusMinus plus={c.plus} minus={c.minus ?? 0} merken={`datei:${pfad}`} /> : 'geändert'}</button>}
        <IconButton icon="dots" label="Mehr" onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          dateiMenue({ path: roh }, { x: r.right - 230, y: r.bottom + 4 }, [
            ...(art === 'html' && session ? [{ icon: 'globe' as const, label: 'In der Vorschau öffnen', hint: 'Die Seite, wie sie wirklich ist, mit Skripten, Zeitleiste und „Zeigen und ändern“.', run: () => void zeigeSeite(pfad) }] : []),
            ...(art && a?.kind === 'text' ? [{ icon: 'screen' as const, label: seite ? 'Als Text zeigen' : art === 'md' ? 'Gestaltet zeigen' : 'Als Seite zeigen', hint: art === 'html' ? 'Die Seite ohne Skripte und ohne Internet ansehen. Mit Skripten zeigt sie der Reiter „Vorschau“.' : 'Überschriften, Listen und Links gestaltet statt als Rohtext.', run: () => setSeite((x) => !x) }] : []),
            ...(a?.kind === 'text' ? [{ icon: 'quote' as const, label: 'Inhalt kopieren', hint: 'Die Datei genau so kopieren, ohne Zeilennummern.', run: () => void kopiere() }] : [])
          ])
        }} />
        <IconButton icon="x" label="Datei schließen" onClick={closeFile} />
      </div>
      {a?.kind === 'text' && !seite && <Zeilen text={a.text ?? ''} pfad={pfad} sprache={a.language} neu={neu} von={ref.startLine} bis={ref.endLine} rest={a.cut ? `… Die Datei ist ${groesse(a.size)} groß. Hier steht der Anfang.` : ''} />}
      {a && (a.kind !== 'text' || seite) && (
        <div className="dv flach">
          {seite && art === 'md' && <Markdown source={a.text ?? ''} className="datei-md" />}
          {seite && art === 'html' && <HtmlPreview html={a.text ?? ''} path={pfad} sessionId={session} rev={rev} />}
          {a.kind === 'bild' && <div className="datei-bild"><img src={a.dataUrl} alt={teile.at(-1)} onLoad={(e) => { const i = e.currentTarget; const n = i.closest('.datei-bild')?.querySelector('.masse'); if (n) n.textContent = `${i.naturalWidth} × ${i.naturalHeight} · ${groesse(a.size)}` }} /><div className="masse lee" /></div>}
          {a.kind === 'binaer' && <div className="lee">Das ist keine Textdatei ({groesse(a.size)}). Über „Mehr“ lässt sie sich im Explorer zeigen.</div>}
          {a.kind === 'weg' && <div className="lee">Diese Datei gibt es hier nicht mehr.</div>}
          {a.kind === 'nein' && <div className="lee">{a.reason}</div>}
        </div>
      )}
    </div>
  )
}

const REIN = new Set<number>()
/** Zeilen mit Nummern. Lange Dateien: nur der sichtbare Teil liegt im Fenster. */
export function Zeilen({ text, pfad, sprache, neu, von, bis, rest }: { text: string; pfad: string; sprache?: string; neu: ReadonlySet<number>; von?: number; bis?: number; rest: string }): React.JSX.Element {
  const roh = useMemo(() => visibleControls(text.replace(/\n$/, '')), [text])
  const zeilen = useMemo(() => (roh.length <= FARBE_MAX ? zeilenHtml(highlightFile(roh, pfad, sprache)) : roh.split('\n').map(escapeHtml)), [roh, pfad, sprache])
  const lang = zeilen.length > FENSTER_AB
  const breit = useMemo(() => (lang ? roh.split('\n').reduce((m, z) => Math.max(m, z.length), 0) : 0), [lang, roh])
  const ref = useRef<HTMLDivElement>(null)
  const [sicht, setSicht] = useState<[number, number]>([0, 120])
  const [zh, setZh] = useState(20)
  const messen = (): void => {
    const el = ref.current
    if (!el) return
    const h = parseFloat(getComputedStyle(el.firstElementChild!).lineHeight) || 20
    setZh((x) => (x === h ? x : h))
    const n = ausschnitt(el.scrollTop, el.clientHeight, h, zeilen.length)
    setSicht((x) => (x[0] === n[0] && x[1] === n[1] ? x : n))
  }
  useLayoutEffect(() => { if (lang) messen() }, [lang, zeilen]) // eslint-disable-line react-hooks/exhaustive-deps
  // Zeilenangabe (datei.ts:12-20): dorthin springen
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const h = parseFloat(getComputedStyle(el.firstElementChild!).lineHeight) || 20
    el.scrollTop = von ? Math.max(0, (von - 1) * h - el.clientHeight / 3) : 0
    if (lang) messen()
  }, [pfad, von, bis]) // eslint-disable-line react-hooks/exhaustive-deps
  const [a, e] = lang ? sicht : [0, zeilen.length]
  const stellen = String(zeilen.length).length
  const markiert = neu.size ? neu : REIN
  return (
    <div className="dv" ref={ref} tabIndex={0} aria-label={`Inhalt von ${pfad}`} onScroll={lang ? messen : undefined}>
      <div className="dif hljs" style={{ '--ln': `${Math.max(3, stellen)}ch`, ...(lang ? { height: zeilen.length * zh, paddingTop: a * zh, minWidth: `calc(${breit + stellen}ch + 48px)`, boxSizing: 'content-box' } : {}) } as React.CSSProperties}>
        {zeilen.slice(a, e).map((z, k) => {
          const n = a + k + 1
          return <div key={n} className={`${markiert.has(n) ? 'a' : ''}${von && n >= von && n <= (bis ?? von) ? ' hier' : ''}`}><span className="ln">{n}</span><span dangerouslySetInnerHTML={{ __html: z || ' ' }} /></div>
        })}
      </div>
      {rest && <div className="lee">{rest}</div>}
    </div>
  )
}
