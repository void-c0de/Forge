// Regeln, die Forge bei jedem Auftrag liest: überall und je Projekt (FORGE.md). Lesen, ändern, Rückgängig - gespeichert wird von selbst, eine
// Sekunde nach dem letzten Zeichen und beim Verlassen, wie am PC. Hat sich die Datei dort inzwischen geändert, fragt die App. Was sich nicht
// sichern ließ, bleibt auf dem Handy stehen und ist beim nächsten Öffnen wieder da (lib/regelentwurf.ts).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { basename } from '../lib/format'
import { regelZahl } from '../lib/gedaechtnis'
import { merkeRegelEntwurf, regelEntwurf } from '../lib/regelentwurf'
import { CH } from '../lib/types'
import { call, getClient, useStore } from '../state/store'
import { einstellen, einstellung, klartext } from '../state/taten'
import { pcJetzt } from '../state/verbindung'
import { fenster, melde, weiter } from '../state/ui'
import { Gruppe, Knopf, Warten, Zeig } from '../ui/Teile'
import { Text } from '../ui/Text'

interface Inhalt { path: string; content: string }
/** ort '' = überall */
const lade = (ort: string): Promise<Inhalt> => (ort ? call(CH.RULES_PROJECT_GET, { cwd: ort }) : call(CH.RULES_GLOBAL_GET))
const schreibe = (ort: string, content: string, expectCurrent: string): Promise<Inhalt> => (ort ? call(CH.RULES_PROJECT_SET, { cwd: ort, content, expectCurrent }) : call(CH.RULES_GLOBAL_SET, { content, expectCurrent }))
const satz = (n: number): string => (n ? `${n} ${n === 1 ? 'Regel' : 'Regeln'}` : 'noch keine')

/** Zahl der eigenen Regeln für die Seite „Gedächtnis“; frisch, sobald die Seite aufgeht oder hier etwas gespeichert wurde. */
let zahl: { n: number; pc: unknown } | null = null // pc: nach einem Wechsel des PCs gilt sie nicht mehr
const hoerer = new Set<() => void>()
const merke = (n: number): void => { zahl = { n, pc: getClient() }; hoerer.forEach((f) => f()) }
export function useRegelZahl(an: boolean): string {
  const jetzt = (): number => (zahl && zahl.pc === getClient() ? zahl.n : 0)
  const n = useSyncExternalStore((f) => { hoerer.add(f); return () => { hoerer.delete(f) } }, jetzt, jetzt)
  useEffect(() => { if (an) void lade('').then((r) => merke(regelZahl(r?.content ?? '')), () => undefined) }, [an])
  return n ? String(n) : ''
}

export const regelnFenster = (): void => fenster({ name: 'Regeln', inhalt: <Orte /> })
function Orte(): React.JSX.Element {
  const chat = useStore((s) => (s.session && !s.session.noFolder ? s.session.cwd : ''))
  const projekte = useStore((s) => s.projects)
  const orte = [...new Set([chat, ...projekte].filter(Boolean))]
  const [n, setN] = useState<Record<string, number>>({})
  const [f, setF] = useState('')
  const alle = orte.join('\n')
  const neu = useCallback((ort: string, text: string): void => { const z = regelZahl(text); setN((x) => ({ ...x, [ort]: z })); if (!ort) merke(z) }, [])
  useEffect(() => {
    let an = true
    void (async () => { for (const o of ['', ...alle.split('\n').filter(Boolean)]) { try { const r = await lade(o); if (!an) return; neu(o, r?.content ?? '') } catch (e) { if (!an) return; if (!o) { setF(klartext(e)); return } } } })()
    return () => { an = false }
  }, [alle, neu])
  if (f) return <p className="leer">{f}</p>
  const auf = (ort: string, name: string): void => regelSeite(ort, name, (t) => neu(ort, t))
  const wert = (o: string): string => (regelEntwurf(pcJetzt(), o) ? 'Nicht gespeichert' : o in n ? satz(n[o]!) : '')
  return (
    <>
      <Gruppe><Zeig symbol="globe" text="Überall" klein="Gilt in jedem Projekt" wert={wert('')} onClick={() => auf('', 'Überall')} /></Gruppe>
      {orte.length > 0 && <Gruppe>{orte.map((o) => <Zeig key={o} symbol="folder" text={basename(o)} klein={<span className="umbruch">{o}</span>} wert={wert(o)} onClick={() => auf(o, basename(o))} />)}</Gruppe>}
      <p className="note">Regeln liest Forge bei jedem Auftrag. Kurz halten.</p>
    </>
  )
}

const regelSeite = (ort: string, name: string, onStand: (text: string) => void): void => weiter({ name, voll: true, inhalt: <Regel ort={ort} name={name} onStand={onStand} /> })
function Regel({ ort, name, onStand }: { ort: string; name: string; onStand: (text: string) => void }): React.JSX.Element {
  const [text, setText] = useState<string | null>(null)
  const [pfad, setPfad] = useState('')
  const [edit, setEdit] = useState(false)
  const [gesichert, setGesichert] = useState(false)
  const [fehler, setF] = useState('')
  const da = useRef('') // zuletzt gelesener bzw. gespeicherter Stand
  const jetzt = useRef('')
  const anfang = useRef('') // Stand beim Öffnen, für „Rückgängig“
  const uhr = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const key = ort ? 'agent.projectMemory' : 'agent.ruleFiles'
  const liest = useStore((s) => einstellung<boolean>(s.pcSettings, key) ?? true)

  const pc = useRef(pcJetzt()).current
  /** Was noch nicht beim PC ist, steht solange auf dem Handy. */
  const halte = useCallback((): void => merkeRegelEntwurf(pc, ort, jetzt.current === da.current ? null : { text: jetzt.current, vor: da.current }), [pc, ort])
  const reihe = useRef<Promise<void>>(Promise.resolve()) // eins nach dem anderen: sonst hielte das zweite Sichern das erste für eine Änderung am PC
  const sichern = useCallback((zwingend = false): Promise<void> => (reihe.current = reihe.current.then(async () => {
    clearTimeout(uhr.current)
    const neu = jetzt.current
    if (neu === da.current && !zwingend) return
    try {
      if (zwingend) da.current = (await lade(ort)).content.trimEnd()
      const r = await schreibe(ort, neu, da.current)
      da.current = r.content.trimEnd()
      if (jetzt.current === neu) jetzt.current = da.current
      halte()
      setF('')
      setGesichert(true)
      onStand(da.current)
    } catch (e) { setF(klartext(e)) }
  })), [ort, onStand, halte])
  const laden = useCallback(async (verwerfen = false): Promise<void> => {
    setF('')
    const offen = verwerfen ? null : regelEntwurf(pc, ort)
    try {
      const r = await lade(ort)
      da.current = jetzt.current = anfang.current = r?.content.trimEnd() ?? ''
      setPfad(r?.path ?? '')
    } catch (e) { setF(klartext(e)); if (!offen) return; anfang.current = offen.vor }
    // Vom letzten Mal liegen geblieben: weiter damit und gleich noch einmal sichern. Hat der PC inzwischen etwas anderes, fragt die App wie sonst.
    if (offen && offen.text !== da.current) { da.current = offen.vor; jetzt.current = offen.text; setEdit(true); void sichern() } else halte()
    setText(jetzt.current)
  }, [pc, ort, sichern, halte])
  // Beim Verlassen: Rest sichern; hat sich etwas geändert, geht es mit einem Tipp zurück
  useEffect(() => {
    void laden()
    return () => {
      void sichern().then(() => {
        if (jetzt.current !== da.current) { melde(`Regeln nicht gespeichert${ort ? ` für ${name}` : ''}`, 'Öffnen', () => { regelnFenster(); regelSeite(ort, name, (t) => { if (!ort) merke(regelZahl(t)) }) }); return }
        const vor = anfang.current, nach = da.current
        if (vor === nach) return
        melde(`Regeln gespeichert${ort ? ` für ${name}` : ''}`, 'Rückgängig', () => { void schreibe(ort, vor, nach).then((r) => { onStand(r.content); melde('Wieder wie vorher') }, (e) => melde(klartext(e))) })
      })
    }
  }, [laden, sichern]) // eslint-disable-line react-hooks/exhaustive-deps
  const setze = (t: string): void => { jetzt.current = t; halte(); setText(t); setGesichert(false); clearTimeout(uhr.current); uhr.current = setTimeout(() => void sichern(), 1000) }

  if (text === null) return fehler ? <><p className="leer">{fehler}</p><div className="acts"><Knopf text="Noch einmal" onClick={() => void laden()} /></div></> : <Warten text="Holt deine Regeln" />
  return (
    <>
      {!liest && <><p className="note">Diese Regeln liest Forge gerade nicht.</p><div className="acts"><Knopf text="Einschalten" onClick={() => void einstellen(key, true)} /></div></>}
      {edit ? (
        <textarea className="feld kbd regeln" autoFocus aria-label={`Regeln: ${name}`} spellCheck={false} value={text} onChange={(e) => setze(e.target.value)} onBlur={() => void sichern()}
          placeholder={ort ? `# ${name}\n\nWie wird geprüft, was liegt wo, was ist zu beachten?` : '- Antworte auf Deutsch, kurz.\n- Nie git push ausführen.'} />
      ) : text.trim() ? <Text text={text} /> : <p className="leer">Noch keine Regeln.</p>}
      {fehler && <><p className="note schlecht" role="alert">{fehler}</p><div className="acts">{jetzt.current === da.current || fehler.includes('geändert') ? <><Knopf text="Neu laden" onClick={() => void laden(true)} />{jetzt.current !== da.current && <Knopf text="Meine Fassung behalten" onClick={() => void sichern(true)} />}</> : <Knopf text="Noch einmal" onClick={() => void sichern()} />}</div></>}
      {!fehler && <p className="note umbruch">{edit && gesichert ? 'Gespeichert' : ort ? pfad || 'FORGE.md im Projekt' : 'Gilt in jedem Projekt'}</p>}
      {!fehler && <div className="acts">{edit ? <Knopf haupt text="Fertig" onClick={() => { void sichern(); setEdit(false) }} /> : <Knopf haupt text={text.trim() ? 'Ändern' : 'Regeln schreiben'} onClick={() => setEdit(true)} />}</div>}
    </>
  )
}
