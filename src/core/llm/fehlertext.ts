// Fehler des Modell-Servers in Worten. Der Rohtext (JSON, Fehlernummern) steht in der Oberflaeche nur unter „Einzelheiten“. Rein.
const SPEICHER = /out of (?:device |host )?memory|OutOf(?:Device|Host|Pool)Memory|failed to allocate|unable to allocate|insufficient memory|not enough (?:gpu |video |device )?memory/i
const UNBEKANNT = /model[^\n]{0,60}not found|could not find (?:real )?model|unknown model|no such model/i
const LAEDT = /loading model|model is loading/i
const START = /unable to start|failed to (?:start|load)|exited prematurely|exit status|error loading model/i
const ABGERISSEN = /ECONNRESET|EPIPE|socket hang up|other side closed|terminated|UND_ERR_SOCKET/i

/** Der lesbare Kern: aus {"error":{"message":"…"}} nur der Satz. */
function kern(t: string): string {
  const s = t.trim()
  try {
    const j = JSON.parse(s) as { error?: unknown; message?: unknown }
    const e = j?.error
    const m = typeof e === 'string' ? e : e && typeof e === 'object' ? (e as { message?: unknown }).message : j?.message
    if (typeof m === 'string' && m.trim()) return m.trim()
  } catch { /* kein (ganzes) JSON */ }
  return /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(s)?.[1]?.replace(/\\"/g, '"').replace(/\\n/g, ' ') ?? s
}
const satz = (t: string): string => (/[.!?…]$/.test(t) ? t : `${t}.`)

/** Fuer eine Klammer in einem anderen Satz: „Zusammenfassung fehlgeschlagen (Der Speicher der Grafikkarte reicht nicht)“. */
export const fehlerKurz = (e: unknown): string => fehlerInWorten(e instanceof Error ? e.message : String(e)).text.replace(/\.$/, '')

/** Meldung in einem Satz; roh = der urspruengliche Text, wenn er mehr sagt. */
export function fehlerInWorten(meldung: string): { text: string; roh?: string } {
  const http = /^HTTP (\d+)(?::\s*([\s\S]*))?$/.exec(meldung.trim())
  const server = http ? null : /^Der Modell-Server meldet einen Fehler: ([\s\S]*)$/.exec(meldung.trim())
  const netz = http || server ? null : /^Verbindung zum Modell-Server unterbrochen \(([\s\S]*)\)\.$/.exec(meldung.trim())
  if (!http && !server && !netz) return { text: meldung }
  const inhalt = http?.[2] ?? server?.[1] ?? netz?.[1] ?? ''
  const status = http ? Number(http[1]) : 0
  const k = kern(inhalt).replace(/\s+/g, ' ')
  const worte = SPEICHER.test(k) ? 'Der Speicher der Grafikkarte reicht nicht.'
    : UNBEKANNT.test(k) ? 'Dieses Modell kennt der Modell-Server nicht.'
      : LAEDT.test(k) ? 'Das Modell wird noch geladen.'
        : START.test(k) ? 'Das Modell ließ sich nicht starten.'
          : status === 401 || status === 403 ? 'Der Modell-Server verlangt einen Zugangsschlüssel.'
            : /ECONNREFUSED/.test(k) ? 'Der Modell-Server antwortet nicht. Läuft er?'
              : netz ? (ABGERISSEN.test(k) ? 'Die Verbindung zum Modell-Server ist abgerissen.' : 'Die Verbindung zum Modell-Server ist unterbrochen.')
                : `${status >= 400 && status < 500 ? 'Der Modell-Server hat die Anfrage abgelehnt' : 'Der Modell-Server meldet einen Fehler'}${k && k.length < 200 && !/^[<{[]/.test(k) ? `: ${satz(k)}` : '.'}`
  return { text: worte, roh: meldung.trim() }
}
