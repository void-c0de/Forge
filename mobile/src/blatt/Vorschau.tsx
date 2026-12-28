// Vorschau am Handy: die echte Seite des Projekts, bedienbar. Sie laeuft am PC (main/handy-seite.ts); hier steht ihr Bild, und Tippen, Wischen
// und Schreiben gehen hin. Beim Wischen folgt das Bild sofort dem Finger (lib/seite.ts, Nachlauf), das naechste Bild loest es ab: zwei Lagen,
// jede an ihrem Rollstand, bewegt wird nur transform. Steht die Seite, zeichnet hier nichts.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { seiteVon, type SeitenFeld, type SeitenFrage, type SeitenStand } from '../../../src/core/handy-seite'
import { Icon } from '../components/Icon'
import { Nachlauf, notizSeite, SeitenVerbindung, type Mass } from '../lib/seite'
import { reducedMotion, ticken } from '../lib/native'
import type { Notiz } from '../lib/stuecke'
import { call } from '../state/store'
import { dateiHoch, klartext, seiteVomPc, zuAlt, type SeiteVomPc } from '../state/taten'
import { gross, melde, menue } from '../state/ui'
import { Knopf, Rund, Warten } from '../ui/Teile'
import { kopiere } from '../ui/Text'

const KEINE = 'In diesem Projekt gibt es noch keine Webseite. Sobald Forge eine baut oder ein Server läuft, siehst du sie hier.'
const kurz = (a: string): string => a.replace(/^https?:\/\//, '').replace(/\/$/, '')
/** Webseite, Nummer oder E-Mail-Adresse, so wie man sie liest. */
const lesbar = (url: string): string => { const t = kurz(url.replace(/^(tel|smsto|sms|mailto):([^?]*).*$/i, '$2')); try { return decodeURIComponent(t) } catch { return t } }
const dunkel = (): boolean => document.documentElement.dataset['theme'] !== 'light'
/** Ein Druck auf die Seite selbst schliesst die Tastatur nicht und markiert nichts. */
const NICHTS = { passive: false } as const

export function Vorschau({ id, stelle }: { id: string; stelle?: Notiz }): React.JSX.Element {
  const [stand, setStand] = useState<SeitenStand | null>(null)
  const [da, setDa] = useState(false) // das erste Bild steht
  const [seiten, setSeiten] = useState<string[]>([])
  const [grund, setGrund] = useState('') // es gibt nichts zu zeigen, bzw. die Leitung ist gerade weg
  const [alt, setAlt] = useState(false)
  const [hinweisWeg, setHinweisWeg] = useState(0)
  const [kopie, setKopie] = useState<SeitenStand['kopie'] | null>(null) // die Seite moechte das kopieren; kommt nur einmal
  const [mass, setMass] = useState<Mass | null>(null)
  const [oben, setOben] = useState(0) // so weit rutscht die Seite hoch, damit das Feld ueber der Tastatur steht
  const aussen = useRef<HTMLDivElement>(null), flaeche = useRef<HTMLDivElement>(null), band = useRef<HTMLDivElement>(null)
  const v = useRef<SeitenVerbindung | null>(null)
  const nl = useRef(new Nachlauf()).current
  const massJetzt = useRef<Mass>({ breite: 372, hoehe: 520, dichte: 2 })
  const feld = stand?.feld ?? null
  const feldDa = useRef(false)
  feldDa.current = !!feld

  // ---- Zeichnen: zwei Lagen, vorn das neueste Bild ----
  const lage = useRef({ vorn: 0, letzte: 0, zeit: 0 })
  const rolle = useCallback((weich: number): void => {
    const b = band.current
    if (!b) return
    b.style.transition = weich && !reducedMotion() ? `transform ${weich}ms linear` : 'none'
    b.style.transform = `translateY(${-nl.sicht}px)`
  }, [nl])
  const zeichne = useCallback(async (s: SeitenStand): Promise<void> => {
    const nr = ++lage.current.letzte
    let bild: ImageBitmap
    try { bild = await createImageBitmap(await (await fetch(s.bild!)).blob()) } catch { return }
    const l = lage.current, b = band.current
    if (!b || nr < l.letzte - 1 || nr < l.zeit) { bild.close(); return } // ueberholt
    l.zeit = nr
    const hinten = 1 - l.vorn
    const c = b.children[hinten] as HTMLCanvasElement, andere = b.children[l.vorn] as HTMLCanvasElement
    if (c.width !== bild.width || c.height !== bild.height) { c.width = bild.width; c.height = bild.height }
    c.getContext('2d', { alpha: false })?.drawImage(bild, 0, 0)
    bild.close()
    c.style.transform = `translateY(${s.y}px)`
    c.style.zIndex = '1'
    andere.style.zIndex = '0'
    l.vorn = hinten
    const vor = nl.sicht
    nl.bild(s.y, s.tat)
    // Schwung: von Bild zu Bild gleiten statt springen
    const d = Math.abs(nl.sicht - vor)
    rolle(!nl.folgt && d > 0.5 && d < massJetzt.current.hoehe ? 80 : 0)
    setDa(true)
  }, [nl, rolle])

  const auf = useRef('') // Adresse, die gerade gezeigt wird: wechselt sie, faengt das Rollen vorn an
  useEffect(() => {
    const m = massJetzt.current
    const el = aussen.current
    if (el && el.clientWidth > 100) { m.breite = Math.min(900, Math.max(240, el.clientWidth)); m.hoehe = Math.min(2_000, Math.max(160, el.clientHeight)) }
    m.dichte = Math.max(1, Math.min(3, window.devicePixelRatio || 1))
    setMass({ ...m })
    const x = (v.current = new SeitenVerbindung(call, id, () => massJetzt.current, dunkel, {
      offen: (o) => { setKopie(null); setSeiten(o.seiten); setGrund(o.id ? '' : o.fehler ?? KEINE); nl.neueSeite() },
      stand: (s) => {
        nl.grenze(s.yMax)
        if (s.laedt && s.adresse !== auf.current) nl.neueSeite()
        auf.current = s.adresse
        setGrund('')
        setStand(s)
        if (s.kopie) setKopie(s.kopie)
        if (s.bild) void zeichne(s)
      },
      pause: (g) => { setStand(null); setGrund(g) },
      zuAlt: () => setAlt(true),
      gesendet: (nr, t) => { if (t.a === 'zug') nl.gesendet(nr, t.y) }
    }, klartext, zuAlt))
    const sicht = (): void => { if (document.hidden) x.stop(); else x.start() }
    if (!document.hidden) x.start()
    document.addEventListener('visibilitychange', sicht)
    return () => { document.removeEventListener('visibilitychange', sicht); x.stop(); v.current = null }
  }, [id, nl, zeichne])

  // Groesse der Seite = Groesse der Flaeche. Die Tastatur macht sie nicht kleiner: die Seite rutscht dann nur hoch.
  useLayoutEffect(() => {
    const el = aussen.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const breite = Math.min(900, Math.max(240, el.clientWidth)), hoehe = Math.min(2_000, Math.max(160, el.clientHeight))
      const m = massJetzt.current
      if (feldDa.current || el.clientWidth < 100 || (m.breite === breite && m.hoehe === hoehe)) return
      Object.assign(m, { breite, hoehe })
      setMass({ ...m })
      v.current?.tu({ a: 'groesse', breite, hoehe })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [alt])
  const frei = feld ? feld.oben + feld.hoehe + 14 : 0
  useLayoutEffect(() => {
    const el = aussen.current
    const f = (): void => setOben(frei && el ? Math.max(0, Math.min(massJetzt.current.hoehe - el.clientHeight, frei - el.clientHeight)) : 0)
    f()
    if (!frei || !el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(f) // die Tastatur geht auf
    ro.observe(el)
    return () => ro.disconnect()
  }, [frei])

  // Notiz auf der Webseite: hin zu ihrer Seite und Stelle; ein Rahmen zeigt sie kurz
  const gezeigt = useRef<'' | 'seite' | 'stelle'>('')
  useEffect(() => {
    if (!stelle?.sel || !da || stand?.laedt || !stand || gezeigt.current === 'stelle') return
    if (!gezeigt.current && stelle.seite) {
      const ziel = notizSeite(stelle.seite, seiten)
      if (!ziel) { gezeigt.current = 'stelle'; melde(`„${stelle.seite}“ ist gerade nicht zu erreichen`); return }
      if (ziel !== stand.adresse && (/^https?:/i.test(ziel) || ziel !== seiteVon(stand.adresse, seiten)?.seite)) { gezeigt.current = 'seite'; v.current?.tu({ a: 'gehe', adresse: ziel }); return }
    }
    gezeigt.current = 'stelle'
    v.current?.tu({ a: 'zeige', sel: stelle.sel })
  }, [stelle, da, stand, seiten])
  const [rahmenWeg, setRahmenWeg] = useState(0)
  const rahmen = stand?.stelle && stand.stelle.nr > rahmenWeg ? stand.stelle : null
  useEffect(() => { if (!rahmen) return; const t = setTimeout(() => setRahmenWeg(rahmen.nr), 2_600); return () => clearTimeout(t) }, [rahmen?.nr]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Finger ----
  const finger = useRef(-1)
  useEffect(() => {
    const el = flaeche.current
    if (!el) return
    const halt = (e: TouchEvent): void => { if (e.cancelable) e.preventDefault() }
    el.addEventListener('touchstart', halt, NICHTS)
    return () => el.removeEventListener('touchstart', halt)
  }, [alt, !!grund]) // eslint-disable-line react-hooks/exhaustive-deps
  const punkt = (e: React.PointerEvent): { x: number; y: number } => { const r = flaeche.current!.getBoundingClientRect(); return { x: Math.round((e.clientX - r.left) * 10) / 10, y: Math.round((e.clientY - r.top) * 10) / 10 } }
  const ende = (e: React.PointerEvent): void => {
    if (finger.current !== e.pointerId) return
    finger.current = -1
    v.current?.tu({ a: 'auf', ...punkt(e) })
    nl.auf()
    setTimeout(() => { if (finger.current < 0) { nl.ruhe(); rolle(120) } }, 420)
  }

  if (alt) return <AlsBild id={id} />
  if (grund && !stand) return <><p className="leer">{grund}</p>{grund !== KEINE && <div className="acts"><Knopf text="Noch einmal" onClick={() => { setGrund(''); v.current?.stop(); v.current?.start() }} /></div>}</>
  const fehler = stand && !stand.laedt ? stand.fehler : undefined
  const hinweis = stand?.hinweis && stand.hinweis.nr > hinweisWeg ? stand.hinweis : null
  const adresse = stand?.adresse ?? ''
  const jetzt = seiteVon(adresse, seiten)?.seite ?? adresse
  const mehr = (e: React.MouseEvent<HTMLButtonElement>): void => menue(e.currentTarget, [
    ...(seiten.length > 1 ? [...seiten.slice(0, 8).map((s) => ({ symbol: s === jetzt ? 'check' as const : 'file' as const, text: kurz(s), tun: () => v.current?.tu({ a: 'gehe', adresse: s }) })), null] : []),
    { symbol: 'pic', text: 'Ganze Seite als Bild', tun: () => { melde('Dein PC nimmt die ganze Seite auf'); void seiteVomPc(id, adresse || undefined).then((b) => { if (b.bild) gross([{ name: b.titel || kurz(b.adresse), url: b.bild }]); else melde(b.fehler ?? KEINE) }, (x) => melde(klartext(x))) } },
    { symbol: 'copy', text: 'Adresse kopieren', tun: () => kopiere(adresse) }
  ])
  return (
    <div className="seite">
      <div className="web" ref={aussen}>
        <div ref={flaeche} className="web-in" role="application" aria-label={`Seite ${stand?.titel || kurz(adresse)}, bedienbar`} style={{ height: mass ? mass.hoehe : undefined, background: stand?.grund, transform: oben ? `translateY(${-oben}px)` : undefined }}
          onPointerDown={(e) => { if (finger.current >= 0 || e.button) return; finger.current = e.pointerId; e.currentTarget.setPointerCapture?.(e.pointerId); const p = punkt(e); nl.ab(p.x, p.y); v.current?.tu({ a: 'ab', ...p }); if (hinweis) setHinweisWeg(hinweis.nr); setKopie(null) }}
          onPointerMove={(e) => { if (finger.current !== e.pointerId) return; const p = punkt(e); v.current?.tu({ a: 'zug', ...p }); if (nl.zug(p.x, p.y)) rolle(0) }}
          onPointerUp={ende} onPointerCancel={ende}>
          <div className="band" ref={band}><canvas /><canvas />{rahmen && <i className="stelle" style={{ transform: `translate(${rahmen.x - 4}px, ${rahmen.y - 4}px)`, width: rahmen.b + 8, height: rahmen.h + 8 }} />}</div>
        </div>
        {!da && !fehler && <div className="web-m"><Warten text="Dein PC öffnet die Seite" /></div>}
        {fehler && <div className="web-m"><p className="leer">{fehler}</p><div className="acts"><Knopf text="Noch einmal" onClick={() => v.current?.tu({ a: 'neu' })} /></div></div>}
        {stand?.frage ? <Frage key={stand.nr} f={stand.frage} v={v} /> : kopie ? (
          <div className="web-f" role="status"><p>Die Seite möchte etwas kopieren<small className="m umbruch zwei">{kopie.text.slice(0, 200)}</small></p><div className="acts"><Knopf haupt text="Kopieren" onClick={() => { setKopie(null); kopiere(kopie.text) }} /><Knopf text="Schließen" onClick={() => setKopie(null)} /></div></div>
        ) : hinweis ? (
          <div className="web-f" role="status"><p>{hinweis.text}{hinweis.url && <small className="m umbruch">{lesbar(hinweis.url)}</small>}</p><div className="acts">{hinweis.url && <Knopf haupt text={/^https?:/i.test(hinweis.url) ? 'Im Browser öffnen' : 'Öffnen'} onClick={() => { setHinweisWeg(hinweis.nr); window.open(hinweis.url, '_blank', 'noreferrer') }} />}<Knopf text="Schließen" onClick={() => setHinweisWeg(hinweis.nr)} /></div></div>
        ) : feld?.art === 'auswahl' ? <Auswahl key={feld.nr} f={feld} v={v} /> : null}
      </div>
      {feld && feld.art !== 'auswahl' ? <Schreiben key={feld.nr} f={feld} v={v} /> : (
        <div className="web-l">
          <Rund className="" name="back" label="Eine Seite zurück" onClick={() => { ticken(); v.current?.tu({ a: 'zurueck' }) }} aus={!stand?.zurueck} />
          <button type="button" className="ad" onClick={mehr} aria-label={`Seite ${kurz(adresse)}, mehr dazu`}><span className="m cut">{kurz(adresse) || '…'}</span></button>
          <Rund className="" name="again" label="Seite neu laden" onClick={() => { ticken(); v.current?.tu({ a: 'neu' }) }} />
        </div>
      )}
    </div>
  )
}

type V = React.RefObject<SeitenVerbindung | null>
/** Das Feld, in dem der Zeiger der Seite steht, direkt ueber der Tastatur: gleicher Inhalt, jede Aenderung geht sofort hin. */
function Schreiben({ f, v }: { f: SeitenFeld; v: V }): React.JSX.Element {
  // Springt die Seite beim Schreiben von selbst weiter, ist ein Teil vielleicht noch unterwegs: gleich mit anzeigen
  const [t, setT] = useState(() => ((f.art === 'text' || f.art === 'zeilen') && v.current?.anfang(f)) || f.wert)
  const eigen = useRef<string[]>([]) // zuletzt selbst geschrieben: das Echo der Seite ist keine Aenderung von ihr (nur aeltere PCs, sonst weiss es allesDa)
  const wann = useRef(Date.now())
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const zu = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Die Seite hat den Inhalt selbst geaendert (Leerzeichen in einer Kartennummer, geleert nach dem Absenden): uebernehmen, sobald niemand mehr tippt
  useEffect(() => {
    if (f.geheim || f.wert === t || (f.tat === undefined ? eigen.current.includes(f.wert) : !v.current?.allesDa(f))) return
    const u = setTimeout(() => setT(f.wert), Math.max(0, wann.current + 500 - Date.now()))
    return () => clearTimeout(u)
  }, [f.wert, f.tat, f.geheim, t, v])
  useEffect(() => {
    const el = ref.current
    el?.focus({ preventScroll: true })
    if (f.art !== 'text' && f.art !== 'zeilen') try { el?.showPicker?.() } catch { /* braucht einen Tipp mehr */ }
    return () => clearTimeout(zu.current)
  }, [f.art])
  const setze = (w: string): void => { setT(w); wann.current = Date.now(); eigen.current = [...eigen.current.slice(-60), w]; v.current?.tu({ a: 'text', wert: w, nr: f.nr, vor: t }) }
  const fertig = (): void => { clearTimeout(zu.current); v.current?.tu({ a: 'fertig' }) }
  const gleich = {
    ref, value: t, className: 'kbd', placeholder: f.name || 'Text auf der Seite', 'aria-label': f.name || 'Text auf der Seite', autoComplete: 'off', autoCapitalize: f.geheim || f.tastatur === 'email' || f.tastatur === 'url' ? 'off' : 'sentences',
    onChange: (e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => setze(e.target.value),
    onFocus: () => clearTimeout(zu.current),
    onBlur: () => { zu.current = setTimeout(fertig, 260) } // Tastatur weggewischt
  }
  return (
    <div className="web-l schreibt">
      {f.art === 'zeilen' ? <textarea {...gleich} rows={Math.min(4, t.split('\n').length)} /> : (
        <input {...gleich} type={f.art !== 'text' ? f.art : f.geheim ? 'password' : 'text'} inputMode={(f.tastatur as 'email' | undefined) ?? 'text'} enterKeyHint="go"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); eigen.current = []; v.current?.tu({ a: 'taste', taste: 'Enter' }) } }} />
      )}
      <Rund className="go" name="check" label="Fertig mit Schreiben" onClick={() => { ticken(); ref.current?.blur(); fertig() }} />
    </div>
  )
}
/** Auswahlliste der Seite mit den Zeilen der App. */
function Auswahl({ f, v }: { f: SeitenFeld; v: V }): React.JSX.Element {
  const an = (f.punkte ?? []).flatMap((p, i) => (p.an ? [i] : []))
  const waehle = (i: number): void => {
    ticken()
    if (f.mehrere) v.current?.tu({ a: 'wahl', i: an.includes(i) ? an.filter((x) => x !== i) : [...an, i], nr: f.nr }); else v.current?.tu({ a: 'wahl', i: [i], nr: f.nr }, { a: 'fertig' })
  }
  return (
    <div className="web-f liste" role="listbox" aria-label={f.name || 'Auswahl'} aria-multiselectable={!!f.mehrere}>
      <div className="kopf"><b className="cut">{f.name || 'Auswahl'}</b><Knopf text="Fertig" onClick={() => v.current?.tu({ a: 'fertig' })} /></div>
      <div className="kg">{(f.punkte ?? []).map((p, i) => <button key={i} type="button" role="option" aria-selected={!!p.an} disabled={p.aus} onClick={() => waehle(i)}><span className={`t${p.an ? ' on' : ''}`}>{p.t || ' '}</span>{p.an && <span className="on"><Icon name="check" /></span>}</button>)}</div>
    </div>
  )
}
/** Die Seite fragt etwas (Hinweis, Ja oder Nein, Eingabe, Datei) und steht so lange still. */
function Frage({ f, v }: { f: SeitenFrage; v: V }): React.JSX.Element {
  const [t, setT] = useState(f.vorgabe ?? '')
  const [laedt, setL] = useState(false)
  const wahl = useRef<HTMLInputElement>(null)
  const weg = (e: unknown): void => { setL(false); melde(klartext(e)) }
  const sage = (ok: boolean): void => { setL(true); void v.current?.antworte({ a: 'antwort', ok, ...(f.art === 'eingabe' && ok ? { text: t } : {}) }).catch(weg) }
  const dateien = async (l: FileList | null): Promise<void> => {
    if (!l?.length) return
    setL(true)
    const pfade: string[] = []
    for (const d of [...l].slice(0, 10)) { const p = await dateiHoch(d); if (!p) { setL(false); return } pfade.push(p) }
    await v.current?.antworte({ a: 'dateien', pfade }).catch(weg)
  }
  return (
    <div className="web-f" role="alertdialog" aria-label="Die Seite fragt">
      <p>{f.text}</p>
      {f.art === 'eingabe' && <input className="feld kbd" value={t} onChange={(e) => setT(e.target.value)} aria-label={f.text || 'Eingabe'} enterKeyHint="go" autoFocus onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); sage(true) } }} />}
      {f.art === 'datei' && <input ref={wahl} type="file" hidden multiple={f.mehrere} onChange={(e) => { void dateien(e.target.files); e.target.value = '' }} />}
      <div className="acts">
        <Knopf haupt aus={laedt} text={laedt ? 'Moment …' : f.art === 'datei' ? 'Datei wählen' : 'OK'} onClick={() => (f.art === 'datei' ? wahl.current?.click() : sage(true))} />
        {f.art !== 'hinweis' && <Knopf aus={laedt} text="Abbrechen" onClick={() => sage(false)} />}
      </div>
    </div>
  )
}

/** Forge am PC ist aelter als die App: dann wie bisher ein Bild der Seite. */
function AlsBild({ id }: { id: string }): React.JSX.Element {
  const [d, setD] = useState<SeiteVomPc | null>(null)
  const [fehler, setF] = useState('')
  const [frage, setFrage] = useState<{ n: number; adresse?: string }>({ n: 0 })
  useEffect(() => { let an = true; setD(null); setF(''); seiteVomPc(id, frage.adresse).then((x) => { if (an) setD(x) }, (e) => { if (an) setF(klartext(e)) }); return () => { an = false } }, [id, frage])
  const neu = (): void => setFrage((x) => ({ ...x, n: x.n + 1 }))
  if (fehler) return <><p className="leer">{fehler}</p><div className="acts"><Knopf text="Noch einmal" onClick={neu} /></div></>
  if (!d) return <Warten text="Dein PC öffnet die Seite" />
  if (!d.bild) return <p className="leer">{d.fehler ?? KEINE}</p>
  return (
    <>
      <div className="zeile"><span className="note m cut">{d.adresse}</span><Knopf text="Neu laden" onClick={neu} /></div>
      {d.seiten.length > 1 && <div className="chips quer">{d.seiten.map((s) => <button key={s} type="button" className="chip m" aria-pressed={s === d.adresse} onClick={() => setFrage({ n: 0, adresse: s })}>{kurz(s)}</button>)}</div>}
      <button type="button" className="web bild" aria-label="Seite groß zeigen" onClick={() => gross([{ name: d.titel || d.adresse, url: d.bild! }])}><img src={d.bild} alt={`Seite ${d.adresse}`} /></button>
      <p className="note">Ein Bild der Seite, aufgenommen von deinem PC. Bedienen kannst du sie, sobald Forge am PC aktualisiert ist.</p>
    </>
  )
}
