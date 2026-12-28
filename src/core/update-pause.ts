// Updates ohne Zugang (PC: main/updater.ts, Handy: mobile/src/lib/updater.ts): wann die automatische Suche bei GitHub wartet und was
// Forge dazu sagt. Reine Funktionen, ohne Netz. Zwei Gruende, ruhig zu bleiben:
//  - 'zugang': ohne Zugang gefragt, GitHub zeigt das Projekt nicht (404, solange es privat ist) - dann nur einmal am Tag fragen.
//  - 'limit':  zu viele Anfragen von diesem Internetanschluss (ohne Zugang 60 je Stunde, Antwort 403 oder 429) - erst nach der Zeit
//              wieder fragen, die GitHub nennt.
// Hat GitHub schon einmal ohne Zugang geantwortet, ist das Projekt oeffentlich (offen, bleibt gemerkt). Fehlt das Release dann, wird es wohl
// gerade erneuert: Jeder Build loescht es und legt es neu an. Das ist kein Grund fuer eine Pause.

export interface UpdatePause {
  /** 'keine' = nicht warten, nur die Notiz „offen“. */
  grund: 'zugang' | 'limit' | 'keine'
  /** Wann GitHub so geantwortet hat (ms). */
  seit: number
  /** Ab dann fragt Forge wieder von selbst (ms). */
  bis: number
  /** GitHub hat schon ohne Zugang geantwortet: das Projekt ist oeffentlich. */
  offen?: true
  /** Seitdem fehlt das Release (ms). */
  fehltSeit?: number
}

/** Projekt oeffentlich: keine Pause, nur gemerkt. */
export const offenNotiz = (now: number): UpdatePause => ({ grund: 'keine', seit: now, bis: 0, offen: true })
/** Release fehlt (404), obwohl GitHub schon ohne Zugang geantwortet hat: Notiz mit dem Beginn der Luecke. null = nie oeffentlich gewesen oder
 *  es fehlt schon einen ganzen Tag - dann gilt das Projekt als privat. */
export function lueckeNotiz(p: UpdatePause | null, now: number): UpdatePause | null {
  const seit = p?.fehltSeit ?? now
  return p?.offen && now - seit < ZUGANG_PAUSE_MS ? { ...offenNotiz(now), fehltSeit: seit } : null
}

/** Projekt noch privat und kein Zugang da: so lange bis zur naechsten automatischen Suche. */
export const ZUGANG_PAUSE_MS = 24 * 3600_000
/** GitHub nennt beim Limit keine Zeit: das Limit gilt je Stunde. */
export const LIMIT_PAUSE_MS = 3600_000
/** Eine Minute verlangt GitHub mindestens; mehr als einen Tag wartet Forge auf keine Angabe. */
const LIMIT_MIN_MS = 60_000
const PAUSE_MAX_MS = 24 * 3600_000

export const ZUGANG_SATZ = 'Für Updates braucht Forge gerade noch deinen Zugang zu GitHub.'
/** Release kurz weg, sonst ist alles in Ordnung. */
export const ERNEUERT_SATZ = 'Das Release wird vielleicht gerade erneuert, meist ist es nach ein paar Minuten wieder da.'
/** Steht an jedem Feld fuer den Zugang. */
export const ZUGANG_NUR_WENN_PRIVAT = 'Nur nötig, solange Forge auf GitHub nicht öffentlich ist.'

/** Kopfzeilen einer Antwort, die ueber das Limit Auskunft geben. */
export interface LimitKopf { retryAfter?: string | null; reset?: string | null; datum?: string | null }

/** Wann darf Forge wieder fragen? retry-after (Sekunden oder Datum) vor x-ratelimit-reset (Unixzeit); ohne Angabe eine Stunde.
 *  Gerechnet wird mit der Uhr von GitHub (Kopfzeile Date), damit eine falsch gestellte Uhr am Geraet nichts verdreht. */
export function limitEnde(k: LimitKopf, now: number): number {
  const dort = Date.parse(k.datum ?? '')
  const jetzt = Number.isFinite(dort) ? dort : now
  const warten = (): number => {
    const ra = (k.retryAfter ?? '').trim()
    if (/^\d+$/.test(ra)) return Number(ra) * 1000
    const datum = ra ? Date.parse(ra) : NaN
    if (Number.isFinite(datum)) return datum - jetzt
    const reset = (k.reset ?? '').trim()
    return /^\d+$/.test(reset) ? Number(reset) * 1000 - jetzt : LIMIT_PAUSE_MS
  }
  return now + Math.min(PAUSE_MAX_MS, Math.max(LIMIT_MIN_MS, warten()))
}

/** Satz zum Limit mit der Uhrzeit, ab der es weitergeht (auf die volle Minute aufgerundet, an einem anderen Tag mit Datum). */
export function limitSatz(bis: number, now: number): string {
  const d = new Date(Math.ceil(bis / 60_000) * 60_000)
  const uhr = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  const tag = d.toDateString() === new Date(now).toDateString() ? '' : `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}, `
  return `GitHub nimmt von diesem Internetanschluss gerade keine weiteren Anfragen an. Ab ${tag}${uhr} Uhr geht es wieder.`
}

/** So lange noch warten (0 = keine Pause). Eine Pause weit in der Zukunft (Uhr zurueckgestellt) zaehlt nicht. */
export function pauseRest(p: UpdatePause | null | undefined, now: number): number {
  if (!p || p.bis - now > PAUSE_MAX_MS) return 0
  return Math.max(0, p.bis - now)
}

/** Gemerkte Pause lesen (Datei am PC, App-Speicher am Handy); alles Unbekannte = keine. */
export function parsePause(raw: unknown): UpdatePause | null {
  const o = (raw ?? {}) as Record<string, unknown>
  const { grund, seit, bis, offen, fehltSeit } = o
  if ((grund !== 'zugang' && grund !== 'limit' && grund !== 'keine') || typeof seit !== 'number' || typeof bis !== 'number' || !Number.isFinite(seit) || !Number.isFinite(bis)) return null
  return { grund, seit, bis, ...(offen === true ? { offen } : {}), ...(typeof fehltSeit === 'number' && Number.isFinite(fehltSeit) ? { fehltSeit } : {}) }
}
