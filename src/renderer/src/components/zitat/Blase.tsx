// Blase zum Zitat (340 px, Vorlage: blas in quelle/zitat.js): oben das Zitat, Feld für die Notiz, Bilder, @ für Dateien, „Anhängen“.
// Enter hängt an (auch ohne Notiz), Umschalt Enter neue Zeile, Esc schließt, ein Klick daneben nur, solange nichts drinsteht.
import React, { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { Zitat } from '../../../../core/zitat'
import { bilderAlsPfade } from '../../lib/bilddazu'
import { erwaehnung, vollPfad, zeigePfad } from '../../lib/baum'
import { mentionAt } from '../../lib/commands'
import { useLayer, useReturnFocus } from '../../lib/layers'
import { basename } from '../../lib/paths'
import { treeApi, useBereich, type Bereich } from '../../state/ordner'
import { toast } from '../../state/store'
import { zitatBilder, zitateVon } from '../../state/zitate'
import { useBild } from '../schritte/Bilder'
import { Icon } from '../ui/Icon'
import Portal from '../ui/Portal'
import { useLage } from './lage'
import { offeneStelle, setzeOffen } from './marken'

const MAX_BILDER = 8
const TREFFER = 5
export interface BlaseGriff { /** Angefangenes (Notiz oder Bild) als Zitat, null = nichts zu verlieren. */ inhalt: () => Zitat | null }

/** Bild am Zitat: gespeicherter Name (gesendet) oder Pfad (Entwurf). */
export function ZitatBild({ bild, onClick }: { bild: string; onClick?: () => void }): React.JSX.Element {
  const url = useBild(bildVon(bild))
  if (!url) return <span className="zb-leer" aria-label={url === null ? 'Bild nicht mehr da' : undefined}><Icon name="pic" /></span>
  return <img src={url} alt="Angehängtes Bild" onClick={onClick} />
}
export const bildVon = (b: string): { name: string; file?: string; pfad?: string } => (/[\\/]/.test(b) ? { name: basename(b), pfad: b } : { name: 'Bild', file: b })

interface Datei { pfad: string; abs: string }
/** Dateien zum Wort nach dem @: dieselbe Suche wie im Eingabefeld (alle Ordner des Projekts); ohne Wort die Dateien ganz oben im Hauptordner. */
function useDateien(b: Bereich, q: string | null): Datei[] {
  const [r, setR] = useState<{ q: string; l: Datei[] }>({ q: '', l: [] })
  const scope = JSON.stringify(b.scope)
  useEffect(() => {
    const api = treeApi()
    if (q === null || !api || !b.scope) return
    let lebt = true
    const nimm = (l: { folder: number; path: string }[]): void => { if (lebt) setR({ q, l: l.slice(0, TREFFER).flatMap((h) => { const f = b.folders[h.folder]; return f ? [{ pfad: zeigePfad(f, h.path), abs: vollPfad(f, h.path) }] : [] }) }) }
    const t = setTimeout(() => {
      void (q ? api.search({ scope: b.scope!, query: q }).then((x) => nimm(x.hits)) : api.list({ scope: b.scope!, folder: 0, dir: '' }).then((x) => nimm(x.entries.filter((e) => !e.dir).map((e) => ({ folder: 0, path: e.name })))))
        .catch(() => nimm([]))
    }, q ? 130 : 0)
    return () => { lebt = false; clearTimeout(t) }
  }, [scope, q]) // eslint-disable-line react-hooks/exhaustive-deps
  return q === null ? [] : r.l
}

export default function Blase({ ref: griff, zitat: z, bereich, alt, onStand, onFertig, onClose }: {
  ref?: React.Ref<BlaseGriff>; zitat: Zitat; bereich: Range[]; alt: boolean
  /** Angefangenes laufend (als Entwurf), null = nichts Neues oder geschlossen */
  onStand: (z: Zitat | null) => void; onFertig: (z: Zitat) => void; onClose: () => void
}): React.JSX.Element {
  const [notiz, setNotiz] = useState(z.notiz ?? '')
  const [bilder, setBilder] = useState<string[]>(z.bilder ?? [])
  const [dateien, setDateien] = useState<Record<string, string>>(z.dateien ?? {})
  const [marke, setMarke] = useState(notiz.length)
  const [k, setK] = useState(0)
  const [zu, setZu] = useState(false) // Liste mit Esc geschlossen
  const box = useRef<HTMLFormElement>(null)
  const feld = useRef<HTMLTextAreaElement>(null)
  const wahl = useRef<HTMLInputElement>(null)
  const b = useBereich()
  const m = mentionAt(notiz, marke)
  const treffer = useDateien(b, m && !zu ? m.query : null)
  const liste = m && !zu ? treffer : []
  const i = Math.min(k, Math.max(0, liste.length - 1))

  const setz = useLage(box, () => { const r = offeneStelle(); if (!r.length || !r[0]!.startContainer.isConnected) return null; const g = document.createRange(); g.setStart(r[0]!.startContainer, r[0]!.startOffset); g.setEnd(r[r.length - 1]!.endContainer, r[r.length - 1]!.endOffset); return g },
    () => document.querySelector(`.composer [data-zitat="${CSS.escape(z.id)}"]`) ?? document.querySelector('.composer .box'))
  useLayoutEffect(() => { setzeOffen({ zitat: z, bereich, neu: setz }); setz(); return () => setzeOffen(null) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useReturnFocus(true)
  useEffect(() => { const t = feld.current; t?.focus({ preventScroll: true }); t?.setSelectionRange(t.value.length, t.value.length) }, [])
  useLayoutEffect(() => { const t = feld.current; if (!t) return; t.style.height = 'auto'; t.style.height = `${Math.min(120, Math.max(22, t.scrollHeight))}px`; setz() }, [notiz, setz])

  const fertig = (): Zitat => {
    const { notiz: _n, bilder: _b, dateien: _d, ...rest } = z
    const n = notiz.trim()
    const da = Object.fromEntries(Object.entries(dateien).filter(([p]) => n.includes(p)))
    return { ...rest, ...(n ? { notiz: n } : {}), ...(bilder.length ? { bilder } : {}), ...(Object.keys(da).length ? { dateien: da } : {}) }
  }
  const geaendert = notiz.trim() !== (z.notiz ?? '') || bilder.join('|') !== (z.bilder ?? []).join('|')
  // fester Griff: beim Wechsel des Chats fragt der Rahmen genau in dem Augenblick, in dem auch diese Blase neu gezeichnet wird
  const inhalt = useRef<() => Zitat | null>(() => null)
  inhalt.current = () => (geaendert ? fertig() : null)
  useImperativeHandle(griff, () => ({ inhalt: () => inhalt.current() }), [])
  // Notiz und Bilder laufend als Entwurf merken: Schliessen oder ein Absturz mit offener Blase verliert nichts
  const stand = useRef(onStand)
  stand.current = onStand
  useEffect(() => stand.current(inhalt.current()), [notiz, bilder, dateien])
  useEffect(() => () => stand.current(null), [])
  useLayer((t) => !!box.current?.contains(t), (taste) => { if (taste || (alt ? !geaendert : !notiz.trim() && !bilder.length)) onClose() })

  const nimm = async (L: FileList | File[]): Promise<void> => {
    const r = await bilderAlsPfade(Array.from(L))
    const platz = MAX_BILDER - new Set([...zitatBilder(zitateVon().filter((x) => x.id !== z.id)), ...bilder]).size
    const neu = r.pfade.filter((p) => !bilder.includes(p))
    if (neu.length) setBilder((cur) => [...cur, ...neu.slice(0, Math.max(0, platz))])
    const zuViel = neu.length - Math.max(0, platz)
    const text = [...r.abgelehnt, ...(zuViel > 0 ? [`Höchstens ${MAX_BILDER} Bilder pro Nachricht, ${zuViel} weggelassen`] : [])].join(' · ')
    if (text) toast(text, 'error')
    feld.current?.focus({ preventScroll: true })
  }
  const setzeText = (text: string, pos: number): void => {
    setNotiz(text); setMarke(pos); setK(0); setZu(false)
    setTimeout(() => { const t = feld.current; t?.focus({ preventScroll: true }); t?.setSelectionRange(pos, pos) }, 0)
  }
  const waehle = (d: Datei): void => {
    if (!m) return
    const wort = `${erwaehnung(d.pfad)} `
    setDateien((c) => ({ ...c, [d.pfad]: d.abs }))
    setzeText(notiz.slice(0, m.start) + wort + notiz.slice(marke).replace(/^\s/, ''), m.start + wort.length)
  }
  const at = (): void => {
    const p = feld.current?.selectionStart ?? notiz.length
    const v = notiz.slice(0, p) + (p && !/\s$/.test(notiz.slice(0, p)) ? ' @' : '@')
    setzeText(v + notiz.slice(p), v.length)
  }
  const taste = (e: React.KeyboardEvent): void => {
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Escape') { e.preventDefault(); if (liste.length) setZu(true); else onClose(); return }
    if (e.target !== feld.current) return
    if (liste.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setK((i + (e.key === 'ArrowDown' ? 1 : liste.length - 1)) % liste.length); return }
    if (liste.length && ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey))) { e.preventDefault(); waehle(liste[i]!); return }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onFertig(fertig()) }
  }
  const mitDateien = (e: { dataTransfer: DataTransfer }): boolean => Array.from(e.dataTransfer.types).includes('Files')
  return (
    <Portal>
      <form className="zb zn" ref={box} role="dialog" aria-label={alt ? 'Zitat ändern' : 'Zitat anhängen'} onKeyDown={taste}
        onSubmit={(e) => { e.preventDefault(); onFertig(fertig()) }}
        onDragOver={(e) => { if (mitDateien(e)) { e.preventDefault(); e.stopPropagation() } }}
        onDrop={(e) => { if (mitDateien(e)) { e.preventDefault(); e.stopPropagation(); void nimm(e.dataTransfer.files) } }}>
        <div className="zn-q" title={z.text.length > 600 ? `${z.text.slice(0, 600)}…` : z.text}>{z.text.slice(0, 400).replace(/\s+/g, ' ')}</div>
        {bilder.length > 0 && (
          <div className="zn-i">
            {bilder.map((p) => <span key={p}><ZitatBild bild={p} /><button type="button" aria-label="Bild entfernen" title="Bild entfernen" onClick={() => { setBilder((c) => c.filter((x) => x !== p)); feld.current?.focus() }}><Icon name="x" size={11} /></button></span>)}
          </div>
        )}
        <textarea ref={feld} rows={1} value={notiz} placeholder="Dazu schreiben, @ für Dateien" aria-label="Notiz zum Zitat" spellCheck
          aria-expanded={liste.length > 0} aria-autocomplete="list"
          onChange={(e) => { setNotiz(e.target.value); setMarke(e.target.selectionStart); setK(0); setZu(false) }}
          onSelect={(e) => setMarke(e.currentTarget.selectionStart)}
          onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void nimm(e.clipboardData.files) } }} />
        {liste.length > 0 && (
          <div className="zn-l" role="listbox" aria-label="Dateien">
            {liste.map((d, n) => <button key={d.pfad} type="button" role="option" aria-selected={n === i} className={n === i ? 'on' : undefined} title={d.abs} tabIndex={-1} onPointerDown={(e) => e.preventDefault()} onClick={() => waehle(d)}><Icon name="file" /><span>{d.pfad}</span></button>)}
          </div>
        )}
        <div className="zn-r">
          <button type="button" className="ib" title="Bild anhängen" aria-label="Bild anhängen" onClick={() => wahl.current?.click()}><Icon name="pic" /></button>
          <button type="button" className="ib" title={b.scope ? 'Datei erwähnen' : 'Dieser Chat hat noch keinen Ordner'} aria-label="Datei erwähnen" disabled={!b.scope} onClick={at}><Icon name="at" /></button>
          <i className="sp" />
          <button type="submit" className="zn-g">{alt ? 'Ändern' : 'Anhängen'}</button>
        </div>
        <input ref={wahl} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={(e) => { const L = Array.from(e.target.files ?? []); e.target.value = ''; if (L.length) void nimm(L) }} />
      </form>
    </Portal>
  )
}
