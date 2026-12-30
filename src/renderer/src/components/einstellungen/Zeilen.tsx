// Eine Einstellung = eine Zeile: Name und kurzer Satz links, Bedienelement rechts. Alles wird sofort gespeichert; Text und Zahlen beim
// Verlassen des Feldes oder mit Enter, Esc stellt den alten Wert wieder her.
import React, { useEffect, useId, useState } from 'react'
import { useStore } from '../../state/store'
import { erlaubt, gleich, setzeWerte, standardVon, wertVon, zuruecksetzen } from '../../state/einstellungen'
import { effortCapsOf, effortMenu } from '../../../../core/effort'
import { Button, IconButton } from '../ui/Button'
import { Switch } from '../ui/Switch'
import { fragVorhandene } from '../GeloeschteChats'
import { ORTE, type SchalterFeld, type TextFeld, type WahlFeld, type ZahlFeld } from './felder'

/** Langer Hilfetext hinter "Mehr". */
export function Mehr({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [auf, setAuf] = useState(false)
  return <>{' '}<button type="button" className="mehr-knopf" aria-expanded={auf} onClick={(e) => { e.preventDefault(); setAuf((a) => !a) }}>{auf ? 'Weniger' : 'Mehr'}</button>{auf && <span className="mehr-text">{children}</span>}</>
}

export interface OptProps {
  name: React.ReactNode
  hilfe?: React.ReactNode
  mehr?: React.ReactNode
  fehler?: string | null
  /** Bedienelement rechts */
  children?: React.ReactNode
  /** Inhalt in ganzer Breite unter der Zeile */
  unten?: React.ReactNode
  /** breites Bedienelement (Textfeld, Auswahl): rutscht in schmalen Spalten unter den Text */
  feld?: boolean
  htmlFor?: string
  id?: string
}
export function Opt({ name, hilfe, mehr, fehler, children, unten, feld, htmlFor, id }: OptProps): React.JSX.Element {
  return (
    <div className={`opt${feld ? ' feld' : ''}${unten ? ' mit' : ''}`} id={id}>
      <div className="opt-text">
        {htmlFor ? <label htmlFor={htmlFor}>{name}</label> : name}
        {(hilfe || mehr) && <small>{hilfe}{mehr && <Mehr>{mehr}</Mehr>}</small>}
        {fehler && <small className="opt-fehler" role="alert">{fehler}</small>}
      </div>
      {children && <div className="opt-bed">{children}</div>}
      {unten && <div className="opt-unten">{unten}</div>}
    </div>
  )
}

/** Knopf, der vor etwas Endgueltigem einmal nachfragt - an Ort und Stelle statt mit einem Systemfenster. */
export function Nachfrage({ children, frage, ja, onJa, disabled, title }: { children: React.ReactNode; frage: string; ja: string; onJa: () => void; disabled?: boolean; title?: string }): React.JSX.Element {
  const [offen, setOffen] = useState(false)
  if (!offen) return <Button small disabled={disabled} title={title} onClick={() => setOffen(true)}>{children}</Button>
  return (
    <span className="nachfrage" role="alertdialog" aria-label={frage} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOffen(false) } }}>
      <span>{frage}</span>
      <Button small kind="danger" autoFocus onClick={() => { setOffen(false); onJa() }}>{ja}</Button>
      <Button small onClick={() => setOffen(false)}>Abbrechen</Button>
    </span>
  )
}

/** Gespeicherter Wert eines Feldes; ohne Eintrag der Wert, den Forge dann benutzt. */
export function useWert(key: string, sonst?: unknown): unknown {
  return useStore((s) => wertVon(s.settings, key) ?? sonst ?? standardVon(key))
}

/** Pfeil zurueck auf den Standard. Erscheint nur, wenn der Wert abweicht. */
function Zurueck({ k, text, sonst }: { k: string; text: (v: unknown) => string; sonst?: unknown }): React.JSX.Element | null {
  const wert = useWert(k, sonst)
  const std = standardVon(k) ?? sonst
  if (gleich(wert, std)) return null
  return <IconButton icon="undo" size={14} className="opt-zurueck" label={`Zurück auf Standard: ${text(std)}`} onClick={() => zuruecksetzen([k], 'Auf Standard zurückgesetzt')} />
}

/** Fehlt der Schalter, den eine Einstellung braucht? Dann ist sie gesperrt und sagt, was zuerst an sein muss. */
function useBraucht(k?: string): string | null {
  const an = useStore((s) => !k || (wertVon(s.settings, k) ?? standardVon(k)) === true)
  return an ? null : `Wirkt nur mit „${ORTE.find((o) => o.feld.art !== 'block' && o.feld.key === k)?.feld.name ?? k}“.`
}

/** Fragen, die sich beim Ausschalten stellen (nachdem es gespeichert ist). */
const BEIM_AUS: Readonly<Record<string, () => Promise<void>>> = { 'ui.keepDeletedChats': fragVorhandene }

export function SchalterZeile({ f }: { f: SchalterFeld }): React.JSX.Element {
  const an = useWert(f.key, f.sonst) === true
  const zu = useBraucht(f.braucht)
  const id = useId()
  return (
    <Opt name={f.name} hilfe={zu ?? f.hilfe} mehr={f.mehr} htmlFor={id}>
      <Zurueck k={f.key} sonst={f.sonst} text={(v) => (v ? 'an' : 'aus')} />
      <Switch id={id} checked={an && !zu} disabled={!!zu} onChange={(v) => { const fertig = setzeWerte({ [f.key]: v }); if (!v) void fertig.then(BEIM_AUS[f.key]) }} />
    </Opt>
  )
}

/** Welle 81: Denkstufen des Modells fuer neue Chats, woertlich. Der gespeicherte Wert steht als die Stufe da, die bei diesem Modell wirklich gilt. */
function useStufen(f: WahlFeld, wert: string): { werte: WahlFeld['werte']; wert: string; name: (v: string) => string } {
  const info = useStore((s) => s.modelsInfo)
  const modell = useStore((s) => s.settings.model.model)
  const familie = useStore((s) => s.settings.model.family)
  const caps = effortCapsOf(info, modell, familie)
  const menu = effortMenu(caps.family, caps.angebot, wert)
  const eigene = menu.options.filter((o) => o.value !== 'off' && o.value === o.label).map((o) => ({ v: o.value, t: o.label }))
  if (!f.stufen || !eigene.length) return { werte: f.werte.some((w) => w.v === wert) || !f.stufen ? f.werte : [...f.werte, { v: wert, t: wert }], wert, name: (v) => f.werte.find((w) => w.v === v)?.t ?? '' }
  const da = eigene.find((w) => w.v === menu.value)
  return { werte: da ? eigene : [{ v: wert, t: menu.label || wert }, ...eigene], wert: da?.v ?? wert, name: (v) => effortMenu(caps.family, caps.angebot, v).label || v }
}

export function WahlZeile({ f }: { f: WahlFeld }): React.JSX.Element {
  const { werte, wert, name } = useStufen(f, String(useWert(f.key, f.sonst) ?? ''))
  const id = useId()
  return (
    <Opt feld name={f.name} hilfe={f.hilfe} mehr={f.mehr} htmlFor={id}>
      <Zurueck k={f.key} sonst={f.sonst} text={(v) => name(String(v))} />
      <select id={id} value={wert} onChange={(e) => void setzeWerte({ [f.key]: e.target.value })}>{werte.map((w) => <option key={w.v} value={w.v}>{w.t}</option>)}</select>
    </Opt>
  )
}

const de = (n: number): string => n.toLocaleString('de-DE')
/** Eingabe einer Zahl pruefen: Zahl, leer (kein eigener Wert) oder ein Satz, was nicht stimmt. */
export function zahlLesen(f: Pick<ZahlFeld, 'min' | 'max' | 'leer' | 'schritt'>, roh: string): { wert?: number; fehler?: string } {
  let t = roh.trim()
  // „32.768“ ist bei ganzen Zahlen der Tausenderpunkt; bei Feldern mit Nachkommastellen bleibt der Punkt ein Komma
  if ((f.schritt ?? 1) >= 1 && /^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '')
  t = t.replace(',', '.')
  if (t === '') return f.leer ? {} : { fehler: 'Hier gehört eine Zahl hin.' }
  const n = Number(t)
  if (!Number.isFinite(n)) return { fehler: 'Das ist keine Zahl.' }
  if (n < f.min || n > f.max) return { fehler: `Zwischen ${de(f.min)} und ${de(f.max)}.` }
  if ((f.schritt ?? 1) >= 1 && !Number.isInteger(n)) return { fehler: 'Bitte eine ganze Zahl.' }
  return { wert: n }
}

/** Adresse des Modell-Servers: fehlt http://, kommt es davor. */
export function adresseLesen(roh: string): { wert?: string; fehler?: string } {
  const v = /^[a-z][a-z0-9+.-]*:\/\//i.test(roh) ? roh : `http://${roh}`
  // Leerzeichen laesst Chromium im Rechnernamen durchgehen (als %20), und „http:/…“ hielte es fuer einen Rechner namens „http“
  try { const u = new URL(v); if (/^https?:$/.test(u.protocol) && !/[\s%]/.test(u.hostname) && !/^https?$/.test(u.hostname) && !/\s/.test(v)) return { wert: v } } catch { /* keine Adresse */ }
  return { fehler: 'Das ist keine Adresse. Beispiel: http://127.0.0.1:8080' }
}

/** Entwurf eines Eingabefeldes: folgt dem gespeicherten Wert, solange nichts getippt ist. */
export function useEntwurf(wert: string, speichern: (roh: string) => string | null): { roh: string; fehler: string | null; zeige: (roh: string) => void; feld: { value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; onBlur: () => void; onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void } } {
  const [roh, setRoh] = useState(wert)
  const [fehler, setFehler] = useState<string | null>(null)
  useEffect(() => { setRoh(wert); setFehler(null) }, [wert])
  const fertig = (): void => { if (roh === wert) { setFehler(null); return } setFehler(speichern(roh)) }
  return {
    roh, fehler, zeige: setRoh,
    feld: {
      value: roh,
      onChange: (e) => { setRoh(e.target.value); if (fehler) setFehler(null) },
      onBlur: fertig,
      onKeyDown: (e) => {
        if (e.key === 'Enter') { e.preventDefault(); fertig() }
        else if (e.key === 'Escape' && (roh !== wert || fehler)) { e.preventDefault(); e.stopPropagation(); setRoh(wert); setFehler(null) }
      }
    }
  }
}

export function ZahlZeile({ f }: { f: ZahlFeld }): React.JSX.Element {
  const w = useWert(f.key, f.sonst)
  const zu = useBraucht(f.braucht)
  const id = useId()
  const e = useEntwurf(w === undefined || w === null ? '' : String(w).replace('.', ','), (roh) => {
    const r = zahlLesen(f, roh)
    if (r.fehler) return r.fehler
    if (!erlaubt(f.key, r.wert)) return 'Dieser Wert geht hier nicht.'
    void setzeWerte({ [f.key]: r.wert })
    return null
  })
  return (
    <Opt name={f.name} hilfe={zu ?? f.hilfe} mehr={f.mehr} fehler={e.fehler} htmlFor={id}>
      <Zurueck k={f.key} sonst={f.sonst} text={(v) => (v === undefined ? f.leer ?? '' : `${de(Number(v))}${f.einheit ? ` ${f.einheit}` : ''}`)} />
      <span className="zahlfeld"><input id={id} type="text" inputMode="decimal" autoComplete="off" placeholder={f.leer} disabled={!!zu} aria-invalid={!!e.fehler} {...e.feld} />{f.einheit && <span className="dim">{f.einheit}</span>}</span>
    </Opt>
  )
}

export function TextZeile({ f }: { f: TextFeld }): React.JSX.Element {
  const w = String(useWert(f.key, f.sonst) ?? '')
  const modelle = useStore((s) => (f.liste === 'modelle' ? s.modelsInfo?.models : undefined))
  const unbekannt = useStore((s) => f.liste === 'modelle' && s.modelsInfo?.status === 'ok' && !!w && !s.modelsInfo.models.some((m) => m.id === w))
  const id = useId()
  const e = useEntwurf(w, (roh) => {
    let v = f.key === 'ui.editorCommand' || f.geheim ? roh : roh.trim()
    if (f.pflicht && !v) return 'Darf nicht leer sein.'
    if (f.adresse) {
      const a = adresseLesen(v)
      if (a.fehler) return a.fehler
      v = a.wert!
    }
    const neu = f.leerWeg && !v ? undefined : v
    if (!erlaubt(f.key, neu)) return v ? 'So geht das hier nicht. Bitte die Schreibweise prüfen.' : 'Darf nicht leer sein.'
    if (v === w) e.zeige(w) // nur anders geschrieben („localhost“ statt „http://localhost“): das Feld zeigt den gespeicherten Wert
    void setzeWerte({ [f.key]: neu })
    return null
  })
  return (
    <Opt feld name={f.name} hilfe={unbekannt ? <>{f.hilfe}<span className="opt-stand">Dieses Modell kennt der Server gerade nicht.</span></> : f.hilfe} mehr={f.mehr} fehler={e.fehler} htmlFor={id}>
      <Zurueck k={f.key} sonst={f.sonst} text={(v) => (v ? `„${String(v)}“` : 'leer')} />
      <input id={id} type={f.geheim ? 'password' : 'text'} autoComplete="off" spellCheck={false} placeholder={f.platzhalter} title={f.geheim ? undefined : e.roh} list={modelle ? `${id}-l` : undefined} aria-invalid={!!e.fehler} {...e.feld} />
      {modelle && <datalist id={`${id}-l`}>{modelle.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</datalist>}
    </Opt>
  )
}

type Eingabe = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'> & { wert: string; onSpeichern: (v: string) => void }
/** Eingabefeld einer Liste: gespeichert wird beim Verlassen oder mit Enter, Esc nimmt das Getippte zurueck. */
export function Feld({ wert, onSpeichern, ...rest }: Eingabe): React.JSX.Element {
  const e = useEntwurf(wert, (v) => { onSpeichern(v); return null })
  return <input type="text" autoComplete="off" spellCheck={false} {...rest} {...e.feld} />
}
/** Dasselbe mehrzeilig; Enter macht hier einen Absatz. */
export function FeldLang({ wert, onSpeichern, ...rest }: Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'onBlur'> & { wert: string; onSpeichern: (v: string) => void }): React.JSX.Element {
  const [roh, setRoh] = useState(wert)
  useEffect(() => setRoh(wert), [wert])
  return <textarea {...rest} value={roh} onChange={(e) => setRoh(e.target.value)} onBlur={() => { if (roh !== wert) onSpeichern(roh) }} />
}
