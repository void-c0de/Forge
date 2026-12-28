// Notizfeld direkt neben der Stelle: Name, Text, „+“ (Bild, auch per Einfuegen), „Gleich an Forge“, Senden. Enter sendet, Umschalt Enter
// neue Zeile, Esc bricht ab. alt = die Marke dieser Notiz wurde verschoben - dann darf der Text leer bleiben. Vorlage: noteBox.
import React, { useLayoutEffect, useRef, useState } from 'react'
import type { ChatImage } from '../../../../core/types'
import type { Rechteck, SeitenNotiz } from '../../../../core/vorschau-types'
import type { Bruecke, Fund } from '../../lib/bruecke'
import { getApi } from '../../state/api'
import { errText, toast } from '../../state/store'
import { alleSenden, notiz, offeneNotizen, setzeVorschau, vorschauApi, vorschauStand } from '../../state/vorschau'
import { Icon } from '../ui/Icon'
import { IconButton } from '../ui/Button'

/** Platz fuer das Feld: unter der Stelle, sonst darueber, sonst unten im Bild. */
export function feldPlatz(r: Rechteck, w: number, h: number, breite: number, hoehe: number): { left: number; top: number } {
  const y = r.y + r.h + (r.y < 34 ? 36 : 14) // ganz oben steht der Name unter dem Rahmen (.hl.low)
  return { left: Math.max(12, Math.min(r.x, breite - w - 12)), top: y + h + 10 < hoehe && y > 0 ? y : r.y - h - 14 > 0 && r.y < hoehe ? r.y - h - 14 : Math.max(10, hoehe - h - 12) }
}
/** Ausschnitt fuer das Modell: die Stelle mit etwas Rand, im sichtbaren Bild. */
function ausschnitt(r: Rechteck, breite: number, hoehe: number): Rechteck {
  const x = Math.max(0, r.x - 24)
  const y = Math.max(0, r.y - 24)
  return { x, y, w: Math.min(breite, r.x + r.w + 24) - x, h: Math.min(hoehe, r.y + r.h + 24) - y }
}

interface Bild { url: string; image?: ChatImage }

export function Notizfeld({ fund, alt, ruht, breite, hoehe, bruecke, ort, seite, zu }: { fund: Fund; alt?: SeitenNotiz; ruht: boolean; breite: number; hoehe: number; bruecke: Bruecke; ort: string; seite: string; zu: () => void }): React.JSX.Element {
  const box = useRef<HTMLFormElement>(null)
  const ta = useRef<HTMLTextAreaElement>(null)
  const datei = useRef<HTMLInputElement>(null)
  const [bild, setBild] = useState<Bild | null>(null)
  const [gleich, setGleich] = useState(() => !offeneNotizen().some((n) => n.st === 'offen'))
  const [sendet, setSendet] = useState(false)
  const [platz, setPlatz] = useState<{ left: number; top: number } | null>(null)
  const w = Math.min(300, breite - 24)
  const text = alt ? 'Was stimmt hier noch nicht? Kann leer bleiben' : 'Was soll sich hier ändern?'

  // Neben die Stelle stellen; waehrend man an der Markierung zieht, bleibt das Feld ruhig stehen und rueckt danach nach
  useLayoutEffect(() => {
    if (ruht || !box.current) return
    const p = feldPlatz(fund.r, w, box.current.offsetHeight, breite, hoehe)
    setPlatz((c) => (c && c.left === p.left && c.top === p.top ? c : p))
  }, [ruht, fund.r.x, fund.r.y, fund.r.w, fund.r.h, w, breite, hoehe, bild])
  const da = !!platz
  useLayoutEffect(() => { if (!ruht && da) ta.current?.focus({ preventScroll: true }) }, [ruht, da]) // unsichtbar nimmt das Feld keine Schreibmarke an

  const nimm = (f: File | undefined): void => {
    if (!f?.type.startsWith('image/')) return
    const q = new FileReader()
    q.onload = () => {
      const url = String(q.result)
      setBild({ url })
      void getApi().files2?.saveImage?.({ name: f.name || 'Bild.png', base64: url }).then((r) => setBild((b) => (b?.url === url ? { url, image: r.image } : b)), (e: unknown) => { setBild(null); toast(errText(e), 'error') })
    }
    q.readAsDataURL(f)
  }
  const senden = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    const x = ta.current?.value.trim() ?? ''
    if (sendet || (bild && !bild.image)) return
    if (!alt && !x && !bild) { ta.current?.focus(); return }
    setSendet(true)
    const { stelle } = fund
    const sessionId = vorschauStand().sessionId!
    const rect = bruecke.hin(ausschnitt(fund.r, breite, hoehe))
    const [info, foto] = await Promise.all([bruecke.info(stelle), rect.w > 4 && rect.h > 4 ? vorschauApi()!.foto({ sessionId, rect, name: `Ausschnitt ${stelle.n}`, zweck: 'notiz' }).then((r) => r?.image, () => undefined) : undefined])
    const mit = { ...(foto ? { foto } : {}), ...(Object.keys(info).length ? { info } : {}), ...(bild?.image ? { img: bild.image } : {}) }
    if (alt) {
      zu()
      if (x || bild) { void notiz({ op: 'marke', id: alt.id, stelle, ort, text: x, ...mit }); return }
      const war = { stelle: { n: alt.n, art: alt.art, doc: alt.doc, ...(alt.sel ? { sel: alt.sel } : {}), ...(alt.rel ? { rel: alt.rel } : {}), ...(alt.tag ? { tag: alt.tag } : {}), ...(alt.t ? { t: alt.t } : {}) }, ort: alt.ort, ...(alt.foto ? { foto: alt.foto } : {}), ...(alt.info ? { info: alt.info } : {}) }
      void notiz({ op: 'marke', id: alt.id, stelle, ort, ...mit })
      toast('Markierung verschoben', 'info', { action: { label: 'Rückgängig', run: () => void notiz({ op: 'marke', id: alt.id, ...war }) }, ms: 8000 })
      return
    }
    zu()
    const l = await notiz({ op: 'neu', notiz: { stelle, text: x, ort, seite, senden: gleich, ...mit } })
    if (l && !gleich) toast(`${l.filter((n) => n.st === 'offen').length} gemerkt, noch nicht gesendet`, 'info', { action: { label: 'An Forge senden', run: alleSenden }, ms: 8000, key: 'notizen-gemerkt' })
  }
  return (
    <form ref={box} className="nb" style={{ width: w, left: platz?.left ?? 0, top: platz?.top ?? 0, visibility: platz ? undefined : 'hidden' }} onSubmit={(e) => void senden(e)}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setzeVorschau({ zeigen: false }); zu() } }}>
      <div className="nt">{fund.stelle.n}</div>
      {bild && <div className="ni"><img src={bild.url} alt="Angehängtes Bild" /><button type="button" onClick={() => setBild(null)}>Entfernen</button></div>}
      <textarea ref={ta} rows={2} placeholder={text} aria-label={text} readOnly={sendet}
        onInput={(e) => { const t = e.currentTarget; t.style.height = 'auto'; t.style.height = `${Math.min(130, t.scrollHeight)}px` }}
        onPaste={(e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/')); if (f) { e.preventDefault(); nimm(f) } }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); box.current?.requestSubmit() } }} />
      <div className="nr">
        <IconButton icon="plus" label="Bild anhängen" onClick={() => datei.current?.click()} />
        {alt ? <span className="nc">Notiz {alt.id}</span>
          : <label className="nc" title="Aus: Die Notiz wird nur gemerkt. So kannst du mehrere sammeln und zusammen senden."><input type="checkbox" checked={gleich} onChange={(e) => setGleich(e.target.checked)} />Gleich an Forge</label>}
        <span className="sp" />
        <button type="submit" className="go" aria-label={alt ? 'Markierung speichern' : 'Notiz senden'} title={alt ? 'Markierung speichern' : 'Notiz senden'}><Icon name="up" /></button>
      </div>
      <input ref={datei} type="file" accept="image/*" hidden onChange={(e) => { nimm(e.target.files?.[0]); e.target.value = '' }} />
    </form>
  )
}
