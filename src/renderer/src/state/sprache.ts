// Welle 96: Sprechen statt tippen - Zustand der Aufnahme fuer Knopf, Zeile im Eingabefeld, Lade-Karte und Einstellungen. Eigener kleiner
// Zustand neben dem Store: der Pegel laeuft am React-Baum vorbei, im Leerlauf gibt es hier keinen Zeitgeber.
import { useSyncExternalStore } from 'react'
import { mikroFehlerText, sprachText, type SprachEreignis, type SprachStand } from '../../../core/sprache'
import { hostPlatform } from '../../../core/platform'
import { gewaehltesMikro, oeffneMikro, type Mikro, type MikroOeffner } from '../lib/mikro'
import { getApi } from './api'
import { abonniere, getState, insertIntoComposer, leaveViews, toast } from './store'

export type SprechPhase = 'ruhe' | 'nimmtAuf' | 'schreibt'
export interface Sprechen {
  phase: SprechPhase
  /** Lade-Karte ueber dem Eingabefeld */
  karte: boolean
  /** Satz in der Karte, z. B. warum noch einmal geladen werden muss */
  kartenText: string | null
  stand: SprachStand | null
  /** Beginn der Aufnahme */
  seit: number
  /** was waehrend der Aufnahme schon erkannt ist */
  text: string
}

let z: Sprechen = { phase: 'ruhe', karte: false, kartenText: null, stand: null, seit: 0, text: '' }
const abos = new Set<() => void>()
const setze = (teil: Partial<Sprechen>): void => { z = { ...z, ...teil }; abos.forEach((f) => f()) }
const abo = (f: () => void): (() => void) => { abos.add(f); return () => abos.delete(f) }
export const sprechen = (): Sprechen => z
export function useSprechen<T>(wahl: (s: Sprechen) => T): T {
  const lies = (): T => wahl(z)
  return useSyncExternalStore(abo, lies, lies)
}

/** Pegel 0..1, etwa zehnmal je Sekunde waehrend einer Aufnahme; rechnet gerade das Modell, nur zweimal je Sekunde (die Grafikkarte gehoert ihm). */
const pegelHoerer = new Set<(p: number) => void>()
export const beiPegel = (f: (p: number) => void): (() => void) => { pegelHoerer.add(f); return () => pegelHoerer.delete(f) }
let pegelAm = 0
function meldePegel(p: number): void {
  const jetzt = Date.now()
  if (getState().activeRunId !== null && jetzt - pegelAm < 500) return
  pegelAm = jetzt
  pegelHoerer.forEach((f) => f(p))
}

/** Das Eingabefeld meldet, wie Text an die Schreibmarke kommt. */
let feld: ((text: string) => void) | null = null
export function meldeSprechFeld(f: (text: string) => void): () => void { feld = f; return () => { if (feld === f) feld = null } }
function einsetzen(text: string, bleiben = false): void {
  if (feld) feld(text)
  else if (bleiben) { insertIntoComposer(text, { inline: true }); toast('Aufnahme beendet. Der Text steht im Eingabefeld.', 'info') } // der Benutzer ist gerade woandershin gegangen
  else { leaveViews(); insertIntoComposer(text, { inline: true }) } // Einstellungen oder Gedaechtnis offen: zurueck zum Chat, ans Ende des Textes
}

let oeffne: MikroOeffner = oeffneMikro
/** Nur Tests: statt des echten Mikrofons. */
export function setzeMikroFuerTests(f: MikroOeffner | null): void { oeffne = f ?? oeffneMikro }
export function sprechenZuruecksetzenFuerTests(): void { lauf?.mikro.stop(); lauf = null; startet = false; startNr = null; sichtAb?.(); sichtAb = null; nachStart = null; schreibt = null; ausgefallen = null; hoert?.(); hoert = null; z = { phase: 'ruhe', karte: false, kartenText: null, stand: null, seit: 0, text: '' }; abos.forEach((f) => f()) }

let lauf: { id: number; mikro: Mikro; teile: string[] } | null = null
let startet = false
/** Aufnahme, deren Mikrofon gerade aufgeht: der Erkenner kann schon vorher ausfallen (Bibliothek laesst sich nicht laden). */
let startNr: number | null = null
let sichtAb: (() => void) | null = null
let nachStart: 'fertig' | 'verwerfen' | null = null
let hoert: (() => void) | null = null
/** Aufnahme, deren Text gerade aufgeschrieben wird, und eine, die der Erkenner nicht ueberlebt hat. */
let schreibt: number | null = null
let ausgefallen: number | null = null

function ereignis(e: SprachEreignis): void {
  if (e.art === 'stand') {
    const warKarte = z.karte && !z.stand?.bereit
    setze({ stand: e.stand, ...(e.stand.bereit ? { karte: false, kartenText: null } : {}) })
    if (warKarte && e.stand.bereit) toast('Die Spracherkennung ist bereit. Klick auf das Mikrofon und sprich.', 'success')
  } else if (e.art === 'teil') {
    if (lauf?.id !== e.id) return
    lauf.teile.push(e.text)
    setze({ text: sprachText(lauf.teile) })
  } else if (e.art === 'aus') {
    if (e.id !== (lauf?.id ?? schreibt ?? startNr)) return // gehoert zu einer frueheren Aufnahme
    ausgefallen = e.id
    lauf?.mikro.stop()
    lauf = null
    setze({ phase: 'ruhe', text: '' })
    toast(e.text, 'error')
  } else if (e.art === 'beenden') {
    if (lauf?.id === e.id) void sprechenFertig(true) // das Fenster ist nicht mehr zu sehen: nie aufnehmen, ohne dass man es sieht
  }
}
function horche(): NonNullable<ReturnType<typeof getApi>['sprache']> | null {
  const api = getApi().sprache ?? null
  if (api && !hoert) hoert = api.onEreignis(ereignis)
  // Eine Aufnahme laeuft nie, ohne dass man sie sieht: wer dabei Einstellungen oder Gedaechtnis oeffnet, beendet sie (der Text bleibt im Feld)
  if (api && !sichtAb) sichtAb = abonniere(() => { if (lauf && (getState().settingsOpen || getState().memoryOpen)) void sprechenFertig(true) })
  return api
}

/** Stand holen (Einstellungen, Karte). Fragt nichts im Internet an. */
export async function ladeSprachStand(): Promise<void> {
  const api = horche()
  if (!api) return
  try { setze({ stand: await api.stand() }) } catch { /* bleibt unbekannt */ }
}
/** Klick auf „Laden“: erst jetzt holt Forge die Dateien. */
export async function sprachLaden(): Promise<void> {
  const api = horche()
  if (!api) return
  try { setze({ stand: await api.laden(), kartenText: null }) } catch (e) { toast(`Laden ging nicht: ${(e as Error).message}`, 'error') }
}
export async function sprachLadenAnhalten(): Promise<void> {
  const api = horche()
  if (api) try { setze({ stand: await api.abbrechen() }) } catch { /* der Stand kommt als Ereignis */ }
}
export async function sprachLoeschen(): Promise<void> {
  const api = horche()
  if (!api) return
  try { setze({ stand: await api.loeschen() }) } catch (e) { toast(`Löschen ging nicht: ${(e as Error).message}`, 'error') }
}
export const sprachKarteZu = (): void => setze({ karte: false, kartenText: null })

async function mikroFehler(e: unknown): Promise<void> {
  const api = horche()
  const name = (e as { name?: string })?.name ?? ''
  let gesperrt = false
  try { gesperrt = (await api?.mikro()) === 'gesperrt' } catch { /* unbekannt */ }
  const text = mikroFehlerText(name, hostPlatform(), gesperrt)
  const win = hostPlatform() === 'win32' && (gesperrt || name === 'NotAllowedError')
  toast(text, 'error', win ? { action: { label: 'Windows-Einstellungen öffnen', run: () => void api?.mikroOeffnen() } } : {})
}

async function beginne(): Promise<void> {
  const api = horche()
  if (!api) { toast('Sprechen gibt es hier nicht.', 'error'); return }
  if (startet) return
  startet = true
  nachStart = null
  try {
    const r = await api.start()
    if (!r.ok) {
      if (r.grund === 'fehlt') setze({ karte: true, kartenText: r.text ?? null, stand: await api.stand() })
      else toast(r.text ?? 'Die Spracherkennung ließ sich nicht starten.', 'error')
      return
    }
    let mikro: Mikro
    startNr = r.id
    try {
      mikro = await oeffne(gewaehltesMikro(), (samples, pegel) => { api.ton(r.id, samples); meldePegel(pegel) }, () => {
        // Mikrofon abgezogen oder vom System weggenommen: was bis dahin gesagt wurde, wird aufgeschrieben
        if (lauf?.id !== r.id) return
        toast('Das Mikrofon ist nicht mehr da. Die Aufnahme wurde beendet; was bis dahin zu hören war, steht im Feld.', 'error')
        void sprechenFertig()
      })
    } catch (e) {
      void api.ende({ id: r.id, verwerfen: true }).catch(() => undefined)
      await mikroFehler(e)
      return
    }
    if (ausgefallen === r.id) { mikro.stop(); return } // der Erkenner fiel aus, waehrend das Mikrofon aufging: die Meldung steht schon da
    // aus Einstellungen oder Gedaechtnis heraus gestartet: zurueck zum Chat, dort stehen Pegel, Zeit und „Verwerfen“
    if (getState().settingsOpen || getState().memoryOpen) leaveViews()
    lauf = { id: r.id, mikro, teile: [] }
    setze({ phase: 'nimmtAuf', seit: Date.now(), text: '', karte: false })
  } catch (e) {
    toast(`Die Spracherkennung ließ sich nicht starten: ${(e as Error).message}`, 'error')
  } finally {
    startet = false
    startNr = null
    const n = nachStart
    nachStart = null
    if (lauf && n === 'fertig') void sprechenFertig()
    else if (lauf && n === 'verwerfen') void sprechenVerwerfen()
  }
}

/** Knopf und Tastenkuerzel: erster Klick startet, zweiter beendet und schreibt auf. */
export async function sprechenUmschalten(): Promise<void> {
  if (z.phase === 'nimmtAuf') return sprechenFertig()
  if (z.phase === 'schreibt') return
  if (z.karte) { sprachKarteZu(); return }
  return beginne()
}

/** Aufnahme beenden: der Text kommt an die Schreibmarke. Abgeschickt wird nie von selbst. */
export async function sprechenFertig(bleiben = false): Promise<void> {
  const l = lauf
  if (!l) { if (startet) nachStart = 'fertig'; return }
  lauf = null
  l.mikro.stop()
  schreibt = l.id
  setze({ phase: 'schreibt' })
  let text = ''
  try { text = await getApi().sprache!.ende({ id: l.id }) } catch { /* unten als „nichts verstanden“ */ }
  schreibt = null
  setze({ phase: 'ruhe', text: '' })
  if (text.trim()) einsetzen(text, bleiben)
  else if (ausgefallen !== l.id) toast('Forge hat nichts verstanden. Ist das richtige Mikrofon gewählt? Das steht in den Einstellungen unter „Sprechen“.', 'info', { ms: 7000 })
}

/** Aufnahme verwerfen (Esc). Ein Versehen laesst sich kurz zuruecknehmen: der Text wird dann doch eingesetzt. */
export async function sprechenVerwerfen(): Promise<void> {
  const l = lauf
  if (!l) { if (startet) nachStart = 'verwerfen'; return }
  lauf = null
  l.mikro.stop()
  const lang = Date.now() - z.seit > 5000 // nur wer schon laenger gesprochen hat, verliert etwas
  setze({ phase: 'ruhe', text: '' })
  let text = ''
  try { text = await getApi().sprache!.ende({ id: l.id, verwerfen: !lang }) } catch { /* verworfen ist verworfen */ }
  if (text.trim()) toast('Aufnahme verworfen.', 'info', { ms: 8000, key: 'sprechen-verworfen', action: { label: 'Doch einsetzen', run: () => einsetzen(text) } })
}

/** Tastenkuerzel: antippen schaltet um; gedrueckt halten nimmt auf, bis man loslaesst. */
export const HALTEN_MS = 450
export function sprechenPerTaste(): void {
  const lief = z.phase !== 'ruhe' || z.karte
  void sprechenUmschalten()
  if (lief || typeof window === 'undefined') return
  const seit = Date.now()
  const los = (e: KeyboardEvent): void => {
    if (e.key === 'Control' || e.key === 'Shift' || e.key === 'Alt' || e.key === 'Meta') return // erst die eigentliche Taste zaehlt
    window.removeEventListener('keyup', los, true)
    if (Date.now() - seit >= HALTEN_MS) void sprechenFertig()
  }
  window.addEventListener('keyup', los, true)
}
