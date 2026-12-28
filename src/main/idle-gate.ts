// Welle 39 Punkt 1: "Der Benutzer ist gerade nicht dran" - Leerlauf-Tor fuer Nebenarbeit, die den einzigen KV-Cache-Platz
// (--parallel 1) belegt (automatischer Pruefer, Lernen aus Dateien, Hintergrund-Aufgaben).
// Welle 72: echtes Signal - Fenster und App melden Tippen, Maus und Scrollen (gedrosselt, IPC.USER_ACTIVITY), dazu jeder eigene
// Auftrag. Die Zeit zaehlt fruehestens ab dem Ende des letzten Auftrags (runEnded): wer dem Lauf nur zusieht, ist nicht "weg".
// wait() kehrt erst zurueck, wenn idleMs lang nichts war und kein Auftrag laeuft; onActivity meldet jede Aktivitaet.
// Bewusst ohne Electron (testbar).

export interface IdleGate {
  /** Aktivitaet des Benutzers melden (Tippen, Maus, Scrollen, Senden). */
  note(): void
  /** Welle 72: ein Auftrag ist fertig - die Leerlauf-Zeit beginnt neu (keine Aktivitaet: Zuhoerer werden nicht gerufen). */
  runEnded(): void
  /** Welle 74: hoechstens noch ms warten, wenn der Benutzer nicht weitertippt (er hat gerade einen Auftrag fuer den Hintergrund abgeschickt). */
  bald(ms: number): void
  /** Wartet auf Leerlauf (idleMs ohne Aktivitaet, kein Auftrag). Abbruch ueber signal -> Fehler 'abgebrochen'. */
  wait(signal?: AbortSignal): Promise<void>
  /** Ist jetzt Leerlauf? */
  idle(): boolean
  /** Zuhoerer je Aktivitaet. Rueckgabe: abmelden. */
  onActivity(fn: () => void): () => void
  idleMs: number
}

export function createIdleGate(o: { idleMs: number; busy: () => boolean; now?: () => number; pollMs?: number }): IdleGate {
  const now = o.now ?? Date.now
  let last = 0
  const listeners = new Set<() => void>()
  const idle = (): boolean => !o.busy() && now() - last >= o.idleMs
  return {
    idleMs: o.idleMs,
    note() {
      last = now()
      for (const fn of [...listeners]) {
        try { fn() } catch { /* Zuhoerer-Fehler nie fatal */ }
      }
    },
    runEnded() {
      last = now()
    },
    bald(ms) {
      last = Math.min(last, now() - o.idleMs + ms)
    },
    idle,
    onActivity(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    async wait(signal) {
      for (;;) {
        if (signal?.aborted) throw new Error('abgebrochen')
        if (idle()) return
        const left = o.busy() ? (o.pollMs ?? 1000) : Math.max(10, o.idleMs - (now() - last))
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, Math.min(left, o.pollMs ?? 1000))
          const onAbort = (): void => { clearTimeout(t); reject(new Error('abgebrochen')) }
          signal?.addEventListener('abort', onAbort, { once: true })
        })
      }
    }
  }
}
