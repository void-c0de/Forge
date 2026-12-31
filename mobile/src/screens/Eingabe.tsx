// Eingabefeld (Vorlage: eingabe() in docs/design/quelle/handy/logik.js): Karte ueber dem Text mit Bildern, Text, "+", Modell-Pille und
// Senden bzw. Stopp. Waechst bis zu einem Drittel, ab vier Zeilen Pfeil zum Verkleinern. Darueber: Karten, eingereihte Nachrichten und - direkt
// am Feld - die Etappen-Karte (Welle 91).
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { applyEmoji, emojiQueryAt, emojifyOutsideCode, searchEmoji } from '../../../src/core/emoji'
import { Icon } from '../components/Icon'
import { berechtigungFenster, aufwandName, modellFenster, modellName, modusName, useTune } from '../blatt/Modell'
import { ordnerFenster, projektDateiFenster, sucheDateien, type DateiTreffer } from '../blatt/Einzelheiten'
import { fotosFenster } from '../blatt/Fotos'
import { Getrennt } from '../blatt/Getrennt'
import { Karte } from '../blatt/Karten'
import { anhaengeVon, ausDatei, ausFoto, istBild, setzeAnhaenge, useAnhang, type Anhang } from '../lib/anhang'
import { useBild } from '../lib/bilder'
import { appendDraft, draftOf, onDraft, setDraft } from '../lib/entwurf'
import { fotoDatei, kannFotos, type Foto } from '../lib/fotos'
import { MAX_MOBILE_IMAGES, prepareMobileImage } from '../lib/image-upload'
import { reducedMotion, ticken } from '../lib/native'
import { filterMobileCommands, slashQueryOf } from '../lib/slash-commands'
import type { ChatImage } from '../lib/types'
import { setzeWeiterbau, useWeiterbau } from '../state/weiterbau'
import { abortRun, beigabenVon, getState, insFeld, NUR_BILD, queueLater, removeQueued, send, sendQueued, set, steerCancel, steerNow, uploadImage, useStore } from '../state/store'
import { bgVerschieben, dateiHoch, einstellung } from '../state/taten'
import { fenster, fensterZu, gross, melde, menue } from '../state/ui'
import { ZitatKarten, ZitatZeichen } from '../components/ZitatKarten'
import { eigenerText, zitatZeile, type Zitat } from '../../../src/core/zitat'
import { beigabenZu, nimmZitate, nimmZitatWeg, useZitate, zitateZu } from '../lib/zitat'
import { befehl, type SendeExtra } from '../ui/befehle'
import { Punkte } from '../ui/Teile'
import { Text } from '../ui/Text'
import { seit } from '../../../src/renderer/src/lib/dauer'
import { BALKEN_MAX, ZEICHEN_WORT, dateienSatz, etappenStand, zeichenVon, zeigLaufende } from '../../../src/renderer/src/lib/etappen'
import { langsamAn } from '../../../src/renderer/src/lib/takt'

// ---- Anhaenge (lib/anhang.ts) ----------------------------------------------------------------------------------------------------------------
function dateienDazu(id: string, l: FileList | File[] | null): void {
  const da = anhaengeVon(id)
  const platz = MAX_MOBILE_IMAGES - da.filter(istBild).length
  const neu: Anhang[] = []
  for (const f of [...(l ?? [])]) {
    const bild = f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(f.name)
    if (bild && neu.filter((x) => x.bild).length >= platz) { melde(`Höchstens ${MAX_MOBILE_IMAGES} Bilder auf einmal`); break }
    neu.push(ausDatei(f, bild))
  }
  if (neu.length) setzeAnhaenge(id, [...da, ...neu])
}
async function fotosDazu(id: string, l: Foto[]): Promise<void> {
  const neu = await Promise.all(l.map(ausFoto))
  setzeAnhaenge(id, [...anhaengeVon(id), ...neu])
}
/** Alles zum PC bringen. null = etwas ging nicht (Meldung steht schon da). */
async function hoch(l: Anhang[]): Promise<{ pfade: string[]; chips: ChatImage[] } | null> {
  const pfade: string[] = [], chips: ChatImage[] = []
  for (const a of l) {
    try {
      if (a.amPc) { pfade.push(a.amPc.pfad); if (a.amPc.bild) chips.push(a.amPc.bild); continue }
      const f = a.foto ? await fotoDatei(a.foto) : a.datei instanceof File ? a.datei : new File([a.datei!], a.name, { type: a.datei!.type })
      if (istBild(a)) {
        const p = await prepareMobileImage(f)
        const r = await uploadImage(p.name, p.base64)
        if (!r) return null
        pfade.push(r.path)
        chips.push(r.image)
      } else { const p = await dateiHoch(f); if (!p) return null; pfade.push(p) }
    } catch (e) { melde(`„${a.name}“ ging nicht: ${(e as Error).message}`); return null }
  }
  return { pfade, chips }
}
/** Ein Anhang am Eingabefeld: Bild zum Antippen, sonst Name. */
function Angehaengt({ a, onGross, onWeg }: { a: Anhang; onGross: () => void; onWeg?: () => void }): React.JSX.Element {
  const amPc = useBild(a.amPc?.bild ? { name: a.name, datei: a.amPc.bild.file } : null, 'klein')
  const url = a.bild ?? amPc
  return (
    <div className={istBild(a) ? '' : 'datei'}>
      {istBild(a) ? url && <img src={url} alt={a.name} onClick={onGross} /> : <span><Icon name="file" /><small>{a.name}</small></span>}
      {onWeg && <button type="button" aria-label={`${a.name} entfernen`} onClick={onWeg}><Icon name="x" /></button>}
    </div>
  )
}

export function Eingabe({ onHin }: { onHin: (z: Zitat) => void }): React.JSX.Element | null {
  const id = useStore((s) => s.session?.id)
  return id ? <Feld key={id} id={id} onHin={onHin} /> : null
}
/** Was im leeren Feld steht, waehrend Forge arbeitet: derselbe Satz wie am PC. Schmales Handy, grosse Schrift: der naechste, der ganz hineinpasst. */
export const HINWEIS = ['Hinweis an den laufenden Auftrag', 'Hinweis an den Auftrag', 'Hinweis']
/** Der erste Satz, der in den Platz passt, sonst der kuerzeste. */
export const passend = (breiten: readonly number[], platz: number): number => { const i = breiten.findIndex((b) => b <= platz); return i < 0 ? breiten.length - 1 : i }
/** Misst die Saetze in der echten Schrift (auch mit der Schriftgroesse von Android) und misst neu, wenn sich Schrift oder Breite aendern. */
function useHinweis(feld: React.RefObject<HTMLTextAreaElement | null>, an: boolean): [string, React.JSX.Element | null] {
  const mass = useRef<HTMLSpanElement>(null)
  const [n, setN] = useState(0)
  useLayoutEffect(() => {
    const el = feld.current, m = mass.current
    if (!an || !el || !m) return
    const miss = (): void => {
      if (!el.clientWidth) return // gerade nicht zu sehen
      const cs = getComputedStyle(el)
      setN(passend([...m.children].map((x) => x.getBoundingClientRect().width), el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)))
    }
    miss()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(miss)
    ro.observe(el)
    ro.observe(m)
    return () => ro.disconnect()
  }, [an, feld])
  return [HINWEIS[n]!, an ? <span ref={mass} className="mass" aria-hidden>{HINWEIS.map((t) => <span key={t}>{t}</span>)}</span> : null]
}
function Feld({ id, onHin }: { id: string; onHin: (z: Zitat) => void }): React.JSX.Element {
  const [text, setText] = useState(() => draftOf(id))
  const [marke, setMarke] = useState(0)
  const [zu, setZu] = useState(false)
  const [geht, setGeht] = useState(false)
  const [lang, setLang] = useState(false)
  const bilder = useAnhang(id)
  const bau = useWeiterbau(id) // Welle 85: Eintrag aus „Weiterbauen“
  const zitate = useZitate(id)
  const laeuft = useStore((s) => !!s.activeRunId)
  const da = useStore((s) => s.conn === 'connected')
  const model = useStore((s) => s.model || s.session?.model || s.modelsInfo?.current || '')
  const mode = useStore((s) => s.mode)
  const tune = useTune()
  const ta = useRef<HTMLTextAreaElement>(null)
  const [hinweis, mass] = useHinweis(ta, laeuft)
  const wahlFoto = useRef<HTMLInputElement>(null), wahlDatei = useRef<HTMLInputElement>(null), kamera = useRef<HTMLInputElement>(null)

  const schreib = useCallback((t: string, zeiger?: number): void => {
    setText(t); setDraft(id, t); setZu(false)
    if (zeiger !== undefined) requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(zeiger, zeiger) } })
  }, [id])
  useEffect(() => onDraft(id, (t) => { setText(t); requestAnimationFrame(() => { const el = ta.current; el?.focus(); el?.setSelectionRange(t.length, t.length) }) }), [id])
  // Plan aendern / Nachricht bearbeiten: Text bzw. Zeiger kommt aus dem Store
  const insert = useStore((s) => s.composerInsert)
  useEffect(() => { if (insert) { set({ composerInsert: null }); appendDraft(id, insert.text) } }, [insert, id])
  const fokus = useStore((s) => s.composerFocus)
  const alt = useRef(fokus)
  useEffect(() => { if (fokus !== alt.current) { alt.current = fokus; ta.current?.focus() } }, [fokus])

  useLayoutEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = '45px'
    const h = el.scrollHeight
    const max = Math.round((document.querySelector('.ph')?.clientHeight ?? 800) / 3)
    setLang(h >= 110)
    el.style.height = `${zu ? 45 : Math.min(h, max)}px`
    el.style.overflowY = !zu && h > max ? 'auto' : 'hidden'
  }, [text, zu, hinweis])

  const leer = !text.trim() && !bilder.length && !zitate.length
  const los = async (danach = false): Promise<void> => {
    if (leer) { ta.current?.focus(); return }
    if (geht) return
    if (!da) { melde('Geht raus, sobald der PC wieder da ist. Tippe dann noch einmal auf Senden.'); return }
    ticken(true)
    let t = emojifyOutsideCode(text.trim()), so: SendeExtra = {}
    const b = await befehl(id, text.trim(), schreib)
    if (b && b.art !== 'auftrag') { if (b.art === 'weg') schreib(''); return }
    if (b) { t = emojifyOutsideCode(b.text); so = b.so }
    let mit: Awaited<ReturnType<typeof hoch>> = { pfade: [], chips: [] }
    if (bilder.length) { setGeht(true); mit = await hoch(bilder); setGeht(false); if (!mit) return }
    if (getState().session?.id !== id) return
    setzeAnhaenge(id, [])
    schreib('')
    if (danach) { const m = nimmZitate(id, t || (mit.pfade.length ? NUR_BILD : '')); queueLater(id, m.text, m.zitate, mit.pfade.length ? { dateien: mit.pfade, bilder: mit.chips } : undefined); return }
    document.dispatchEvent(new CustomEvent('forge:unten'))
    const m = nimmZitate(id, t)
    await send(m.text, { ...so, ...(mit.pfade.length ? { attachments: mit.pfade, imageChips: mit.chips } : {}), ...(m.zitate ? { zitate: m.zitate } : {}) })
  }

  const plus = (e: React.MouseEvent<HTMLButtonElement>): void => {
    const knopf = e.currentTarget
    menue(knopf, [
      { symbol: 'cam', text: 'Kamera', tun: () => kamera.current?.click() },
      { symbol: 'pic', text: 'Fotos', tun: () => (kannFotos() ? fotosFenster({ platz: MAX_MOBILE_IMAGES - bilder.filter(istBild).length, nimm: (f) => void fotosDazu(id, f), alle: () => wahlFoto.current?.click() }) : wahlFoto.current?.click()) },
      { symbol: 'file', text: 'Dateien', tun: () => wahlDatei.current?.click() },
      null,
      { symbol: 'folder', text: 'Aus dem Projekt', tun: () => projektDateiFenster(id, (p) => { const t = draftOf(id); const n = `${t}${t && !/\s$/.test(t) ? ' ' : ''}@${p} `; fensterZu(); schreib(n, n.length) }) },
      { symbol: 'foldplus', text: 'Ordner hinzufügen', tun: () => ordnerFenster(id) },
      null,
      { symbol: 'hand', text: 'Berechtigung', klein: modusName(mode), tun: berechtigungFenster }
    ])
  }
  const stopp = laeuft && leer
  return (
    <>
      <Karte />
      <Wartende id={id} />
      <Getrennt />
      <Etappen />
      <div className={`bx${zu ? ' kl' : ''}`}>
        {mass}
        <Vorschlaege id={id} text={text} marke={marke} setze={schreib} />
        {bau && !laeuft && <div className="ath"><div className="datei"><span><Icon name="mark" /><small>Gedächtnis: {bau.titel}</small></span><button type="button" aria-label="Gedächtnis-Eintrag entfernen" onClick={() => { ticken(); setzeWeiterbau(id, null) }}><Icon name="x" /></button></div></div>}
        {bilder.length > 0 && (
          <div className="ath">{bilder.map((a) => (
            <Angehaengt key={a.id} a={a} onGross={() => { const l = bilder.filter(istBild); gross(l.map((b) => ({ name: b.name, ...(b.bild ? { url: b.bild } : { datei: b.amPc!.bild!.file }) })), l.indexOf(a)) }}
              onWeg={geht ? undefined : () => { ticken(); setzeAnhaenge(id, bilder.filter((b) => b !== a)) }} />))}</div>
        )}
        <ZitatKarten liste={zitate} onHin={onHin} onWeg={(z) => { ticken(); const zurueck = nimmZitatWeg(id, z.id); melde('Zitat entfernt', 'Rückgängig', zurueck) }} />
        {lang && <button type="button" className="klb" aria-label="Feld verkleinern oder vergrößern" style={zu ? { transform: 'rotate(180deg)' } : undefined} onClick={() => setZu(!zu)}><Icon name="down" /></button>}
        <textarea id="feld" ref={ta} rows={1} value={text} placeholder={laeuft ? hinweis : 'Auftrag oder Frage'} aria-label="Nachricht" style={lang ? { paddingRight: 44 } : undefined}
          onChange={(e) => { schreib(e.target.value); setMarke(e.target.selectionStart ?? e.target.value.length) }} onSelect={(e) => setMarke(e.currentTarget.selectionStart ?? 0)}
          onPaste={(e) => { const f = [...(e.clipboardData?.files ?? [])]; if (f.length) { e.preventDefault(); dateienDazu(id, f) } }} />
        <div className="br">
          <button type="button" className="c" aria-label="Hinzufügen" onClick={plus}><Icon name="plus" /></button>
          <button type="button" className="md cut" aria-label={`Modell ${modellName(model)}, Aufwand ${aufwandName(tune)}`} onClick={modellFenster}>{modellName(model)}{tune.effortLabel && <span>{tune.effortLabel}</span>}</button>
          <button type="button" className={`go${stopp ? ' hlt' : ''}`} aria-label={stopp ? 'Anhalten' : geht ? 'Lädt hoch' : laeuft ? 'Gleich mitgeben' : 'Senden'} aria-busy={geht}
            onClick={() => { if (stopp) { ticken(true); void abortRun() } else void los() }}
            onContextMenu={(e) => { e.preventDefault(); if (laeuft && !leer) menue(e.currentTarget, [{ symbol: 'up', text: 'Gleich mitgeben', klein: einstellung<boolean>(getState().pcSettings, 'agent.zwischenantwort') ? 'Forge antwortet kurz und arbeitet weiter' : 'Forge liest es beim nächsten Schritt', tun: () => void los() }, { symbol: 'clock', text: 'Danach senden', klein: 'Als eigener Auftrag', tun: () => void los(true) }]) }}>
            {geht ? <Punkte /> : <Icon name={stopp ? 'stop' : 'up'} />}
          </button>
        </div>
        <input ref={wahlFoto} type="file" accept="image/*" multiple hidden onChange={(e) => { dateienDazu(id, e.target.files); e.target.value = '' }} />
        <input ref={wahlDatei} type="file" multiple hidden onChange={(e) => { dateienDazu(id, e.target.files); e.target.value = '' }} />
        <input ref={kamera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { dateienDazu(id, e.target.files); e.target.value = '' }} />
      </div>
    </>
  )
}

/** Wartende Nachricht: der eigene Text, davor die Zeichen fuer Zitat und Bilder. */
function WartText({ text, bilder }: { text: string; bilder?: number }): React.JSX.Element {
  const z = zitateZu(text)
  return <span className="cut">{z && <span className="zq-wart"><ZitatZeichen size={14} /></span>}{!!bilder && <span className="zq-wart"><Icon name="pic" /></span>}{eigenerText(text, z) || (z ? zitatZeile(z.liste[0]!, 120) : '')}</span>
}
/** Nachrichten, die waehrend des Laufs warten: mit "Jetzt", Ändern, Zurückziehen. Ändern holt alles zurueck, auch Zitate und Bilder. */
function Wartende({ id }: { id: string }): React.JSX.Element | null {
  const runId = useStore((s) => s.activeRunId)
  const st = useStore((s) => (s.activeRunId ? s.steering[s.activeRunId] : undefined))?.filter((n) => !n.zwischen) // Welle 84: die anderen stehen als Blase im Chat
  const q = useStore((s) => s.queued[id])
  if (!st?.length && !q?.length) return null
  return (
    <>
      {runId && st?.map((w) => (
        <div key={w.id} className="wt"><WartText text={w.text} bilder={beigabenVon(w.id)?.dateien?.length} />
          <button type="button" className="j" onClick={() => { ticken(); void steerNow(runId, w.id) }}>Jetzt</button>
          <button type="button" aria-label="Ändern" onClick={() => { ticken(); const n = beigabenVon(w.id); void steerCancel(runId, w.id).then((ok) => { if (ok) insFeld(id, { text: w.text, ...n }) }) }}><Icon name="pen" /></button>
          <button type="button" aria-label="Zurückziehen" onClick={() => { ticken(); void steerCancel(runId, w.id) }}><Icon name="x" /></button>
        </div>))}
      {q?.map((t, i) => (
        <div key={`q${i}`} className="wt"><WartText text={t} bilder={beigabenZu(t)?.dateien?.length} />{runId ? <small>danach</small> : <button type="button" className="j" onClick={() => { ticken(); sendQueued(id, i) }}>Jetzt</button>}
          <button type="button" aria-label="Ändern" onClick={() => { const n = beigabenZu(t); removeQueued(id, i); insFeld(id, { text: t, ...n }) }}><Icon name="pen" /></button>
          <button type="button" aria-label="Zurückziehen" onClick={() => removeQueued(id, i)}><Icon name="x" /></button>
        </div>))}
    </>
  )
}

/** Uhr ohne React: schreibt einmal je Sekunde den Text, und nur, solange man die App sieht (lib/takt.ts des PCs). */
function Uhr({ von }: { von: number }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const zeig = (): void => { if (ref.current) ref.current.textContent = seit(Date.now() - von) }
    zeig()
    return langsamAn(zeig, 1000)
  }, [von])
  return <span ref={ref}>{seit(Date.now() - von)}</span>
}
/** Ring der laufenden Etappe: alle halbe Sekunde eine Vierteldrehung (data-v am Kasten, styles/app.css .ek). Kein Dauerlauf, keiner im Hintergrund. */
function useViertel(ref: React.RefObject<HTMLElement | null>, an: boolean): void {
  useEffect(() => {
    if (!an || reducedMotion()) return
    let v = 0
    const ab = langsamAn(() => { if (ref.current) ref.current.dataset['v'] = String((v = (v + 1) % 4)) })
    return () => { ab(); if (ref.current) delete ref.current.dataset['v'] }
  }, [an, ref])
}
/** Welle 91: Etappen-Karte am oberen Rand des Eingabefelds, dieselbe wie am PC (components/eingabe/Etappen.tsx). Kopf: je Etappe ein Balken, Titel der
 *  laufenden Etappe, „2 von 4“, Pfeil. Aufgeklappt: Liste mit Haken, Ring, Kreis, Kreuz; darunter „Arbeitet seit …“, „In den Hintergrund“, „Anhalten“. */
function Etappen(): React.JSX.Element | null {
  const runId = useStore((s) => s.activeRunId)
  const tasks = useStore((s) => (s.activeRunId ? s.tasks[s.activeRunId] : undefined))
  const notiz = useStore((s) => (s.activeRunId ? s.notes[s.activeRunId] : ''))?.trim()
  const start = useStore((s) => s.runs.find((r) => r.runId === s.activeRunId)?.startedAt ?? null)
  // wartet auf dich oder steht in der Schlange: dann gilt keine Etappe als laufend und nichts dreht sich
  const wartet = useStore((s) => !!s.activeRunId && [...s.permissions, ...s.asks].some((p) => p.runId === s.activeRunId))
  const schlange = useStore((s) => s.runs.some((r) => r.runId === s.activeRunId && r.status === 'queued'))
  const [auf, setAuf] = useState(false)
  const kasten = useRef<HTMLDivElement>(null)
  const id = useId()
  const liste = useRef<HTMLOListElement>(null)
  useEffect(() => setAuf(false), [runId])
  useLayoutEffect(() => { if (auf) zeigLaufende(liste.current) }, [auf])
  const ruht = wartet || schlange
  const st = tasks?.length ? etappenStand(tasks, ruht) : null
  useViertel(kasten, auf && !ruht && !!st && st.laufend >= 0)
  if (!runId || !tasks || !st) return null
  return (
    <div ref={kasten} className="ek">
      <button type="button" className="ek-k" aria-expanded={auf} aria-controls={id} aria-label={`Etappe ${st.nr} von ${st.von}: ${st.titel}`} onClick={() => { ticken(); setAuf(!auf) }}>
        {st.von <= BALKEN_MAX && <span className={`ek-b${st.von > 6 ? ' viele' : ''}`} aria-hidden="true">{tasks.map((t, i) => <i key={t.id} className={zeichenVon(t, i === st.laufend)} />)}</span>}
        <span className="ek-t cut">{auf ? 'Etappen' : st.titel}</span><span className="ek-n">{st.nr} von {st.von}</span><Icon name="down" />
      </button>
      <div className={`ek-f${auf ? ' auf' : ''}`} id={id}>
        <div>
          <ol className="ek-l" ref={liste}>{tasks.map((t, i) => {
            const z = zeichenVon(t, i === st.laufend)
            return <li key={t.id} className={`${z}${z === 'on' && ruht ? ' steht' : ''}`}><span className="ek-m" role="img" aria-label={ZEICHEN_WORT[z]} /><span className="ek-s">{t.title}{t.summary && <small>{t.summary}</small>}</span>{t.files.length > 0 && <small>{dateienSatz(t.files.length)}</small>}</li>
          })}</ol>
          {notiz && <button type="button" className="ek-z" onClick={() => { ticken(); fenster({ name: 'Notizen des Modells', inhalt: <Text text={notiz} /> }) }}><Icon name="note" /><span>Notizen des Modells</span><Icon name="right" /></button>}
          <div className="ek-u">
            <span>{wartet ? 'Wartet auf dich' : schlange ? 'Wartet, bis ein anderer Auftrag fertig ist' : auf && start !== null ? <>Arbeitet seit&nbsp;<Uhr von={start} /></> : null}</span>
            <button type="button" onClick={() => { ticken(); void bgVerschieben(runId) }}>In den Hintergrund</button>
            <button type="button" onClick={() => { ticken(true); void abortRun() }}>Anhalten</button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Beim Tippen: "/" zeigt Befehle, "@" Dateien aus dem Projekt, ":na" passende Emoji fuer die eigene Nachricht. */
function Vorschlaege({ id, text, marke, setze }: { id: string; text: string; marke: number; setze: (t: string, zeiger?: number) => void }): React.JSX.Element | null {
  const q = slashQueryOf(text)
  const at = useMemo(() => /(^|\s)@([^\s@]*)$/.exec(text.slice(0, marke)), [text, marke])
  const em = emojiQueryAt(text, marke)
  const [l, setL] = useState<DateiTreffer[]>([])
  const suche = at?.[2]
  useEffect(() => {
    if (suche === undefined) { setL([]); return }
    let an = true
    const t = setTimeout(() => sucheDateien(id, suche, 6).then((x) => { if (an) setL((x ?? []).filter((y) => !y.symbol)) }, () => undefined), 120)
    return () => { an = false; clearTimeout(t) }
  }, [id, suche])
  const zeilen: { k: string; t: string; s?: string; tun: () => void }[] = []
  if (q !== null) for (const c of filterMobileCommands(q)) zeilen.push({ k: c.name, t: `/${c.zeigen}`, s: c.desc, tun: () => { setze(''); if (c.arg) setze(`/${c.zeigen} `, c.zeigen.length + 2); else void befehl(id, `/${c.name}`, setze) } })
  else if (suche !== undefined) for (const d of l) zeilen.push({ k: d.path, t: d.path, tun: () => { const bis = marke - suche.length; const n = `${text.slice(0, bis)}${d.path} `; setze(n + text.slice(marke), n.length) } })
  else if (em) for (const e of searchEmoji(em.query, 5)) zeilen.push({ k: e.name, t: `${e.emoji} ${e.name}`, tun: () => { const r = applyEmoji(text, em, marke, e.emoji); setze(r.text, r.caret) } })
  if (!zeilen.length) return null
  return <div className="vor-liste" role="listbox" aria-label="Vorschläge">{zeilen.map((z) => <button key={z.k} type="button" role="option" aria-selected={false} onPointerDown={(e) => e.preventDefault()} onClick={() => { ticken(); z.tun() }}><span className="cut">{z.t}</span>{z.s && <small className="cut">{z.s}</small>}</button>)}</div>
}
