import { ausgabeLeser, systemSeiten, type Seiten } from './tools/ausgabe-kodierung'
// Welle 74: einen einzelnen laufenden Schritt steuern (Knopf "Schritt abbrechen" unter der Live-Ausgabe). Der Agent meldet jeden Aufruf an,
// solange er laeuft; der Auftrag selbst laeuft weiter, das Modell bekommt nur ein "vom Benutzer abgebrochen" als Ergebnis.
const running = new Map<string, AbortController>()
const key = (runId: string, callId: string): string => `${runId}:${callId}`

/** Angehaengt an die Ausgabe eines abgebrochenen Schritts (Modell und Anzeige lesen es). */
export const STEP_ABORTED = 'Schritt vom Benutzer abgebrochen – der Auftrag läuft weiter. Wiederhole ihn nicht unverändert.'

/** Dasselbe, wenn der Benutzer den ganzen Auftrag anhaelt, waehrend der Schritt laeuft: kein Fehler, sondern seine Entscheidung. */
export const STEP_STOPPED = 'Schritt vom Benutzer abgebrochen – er hat den Auftrag gestoppt.'

export interface StepHandle { signal: AbortSignal; aborted(): boolean; end(): void }
/** Schritt anmelden: signal = Stopp des ganzen Laufs ODER nur dieses Schritts. end() immer aufrufen (finally). */
export function beginStep(runId: string, callId: string, runSignal: AbortSignal): StepHandle {
  const c = new AbortController()
  const k = key(runId, callId)
  running.set(k, c)
  const onRun = (): void => c.abort()
  if (runSignal.aborted) c.abort()
  else runSignal.addEventListener('abort', onRun, { once: true })
  return {
    signal: c.signal,
    aborted: () => c.signal.aborted && !runSignal.aborted,
    end: () => {
      runSignal.removeEventListener('abort', onRun)
      if (running.get(k) === c) running.delete(k)
    }
  }
}

/** Laufenden Schritt abbrechen. false = er laeuft nicht (mehr). */
export function abortStep(runId: string, callId: string): boolean {
  const c = running.get(key(runId, callId))
  if (!c || c.signal.aborted) return false
  c.abort()
  return true
}

/** Hoechstens so oft meldet ein laufender Befehl neue Ausgabe (ms) und so viel Text je Meldung (das Ende zaehlt). */
export const LIVE_OUTPUT_MS = 350
export const LIVE_OUTPUT_CHARS = 12_000
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g

/** Sammelt die Ausgabe eines laufenden Befehls und meldet sie gebuendelt weiter (kein Ereignis je Zeile). stop() = nichts mehr melden. */
export function liveOutput(send: (text: string) => void, seiten: () => Seiten | null = systemSeiten): { onOutput: (b: Buffer) => void; stop: () => void } {
  const dec = ausgabeLeser(seiten) // Welle 91: Zeichen über zwei Blöcke, unter Windows die passende Kodierung je Zeile
  let text = ''
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  const flush = (): void => {
    timer = null
    if (stopped || !text) return
    const out = text.length > LIVE_OUTPUT_CHARS ? text.slice(-LIVE_OUTPUT_CHARS) : text
    text = ''
    send(out)
  }
  return {
    onOutput: (b) => {
      if (stopped) return
      text += dec.lies(b).replace(ANSI, '').replace(/\r\n/g, '\n')
      timer ??= setTimeout(flush, LIVE_OUTPUT_MS)
    },
    stop: () => { stopped = true; if (timer) clearTimeout(timer) }
  }
}
