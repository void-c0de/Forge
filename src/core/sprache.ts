// Welle 96: Sprechen statt tippen. Hier steht, was Forge dafuer einmal herunterlaedt (feste Adresse, Groesse und Pruefsumme je Datei),
// und was Hauptprozess, Arbeiter und Fenster miteinander austauschen. Rein: kein Electron, kein Node, kein DOM.
//
// Erkenner: Parakeet TDT 0.6b v3 (int8) ueber die fertige Bibliothek sherpa-onnx 2.0.4, dazu die Sprechpausen-Erkennung Silero VAD.
// Alles rechnet auf dem Prozessor; die Grafikkarte bleibt dem Sprachmodell. Die Aufnahme verlaesst den PC nie: das Netz wird nur fuer
// diese Dateien gebraucht, und nur nach einem Klick auf „Laden“.

/** Abtastrate, mit der das Fenster aufnimmt und der Erkenner rechnet. */
export const SPRACH_RATE = 16000
/** Fenster der Sprechpausen-Erkennung in Abtastwerten (so verlangt es Silero VAD bei 16 kHz). */
export const VAD_FENSTER = 512
/** Laengstes Stueck, das am Stueck erkannt wird. Redet jemand laenger ohne Pause, teilt die Sprechpausen-Erkennung bei der naechsten kleinen Luecke. */
export const STUECK_SEK = 25
/** So lange bleibt der Erkenner nach der letzten Aufnahme geladen (rund 0,85 GB Arbeitsspeicher), dann beendet er sich. */
export const SPRACH_LEERLAUF_MS = 5 * 60_000
/** Mehr nimmt eine einzelne Nachricht mit Ton nie mit (das Fenster schickt alle 100 ms rund 1600 Werte). */
export const TON_MAX_WERTE = SPRACH_RATE * 5

/** Eine Datei, die aus einem heruntergeladenen Paket ausgepackt wird. */
export interface PaketDatei { name: string; bytes: number; sha256: string }
export interface SprachDatei {
  /** Ablage unter <Datenordner>/sprache/ */
  ziel: string
  url: string
  bytes: number
  sha256: string
  /** nur auf diesem System noetig (fehlt = ueberall) */
  plattform?: 'win32' | 'linux'
  /** .tgz aus der npm-Registry: nur diese Dateien werden ausgepackt (in den Ordner von `ziel`), das Paket selbst wird danach geloescht */
  auspacken?: readonly PaketDatei[]
}

const HF = 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/1b9656b62082e659d631466eedad15e7fa75b2e0'
/** Ordner der Bibliothek je System (der Datenordner kann zwischen Windows und Linux geteilt sein). */
export const bibOrdner = (plattform: string): string => `bib-${plattform === 'win32' ? 'win' : plattform}-x64`

/**
 * Feste Liste. Quellen: Hugging Face (Modell, feste Revision) und die npm-Registry (Bibliothek). Lizenzen: Parakeet CC-BY-4.0 (NVIDIA),
 * sherpa-onnx Apache-2.0, onnxruntime MIT, Silero VAD MIT - genannt in SPRACH_LIZENZEN.
 */
export const SPRACH_DATEIEN: readonly SprachDatei[] = [
  {
    ziel: `${bibOrdner('win32')}/paket.tgz`, plattform: 'win32', bytes: 9321134,
    url: 'https://registry.npmjs.org/sherpa-onnx-win-x64/-/sherpa-onnx-win-x64-2.0.4.tgz',
    sha256: 'c06fd841b2b3c62b2c4f31b47a5262c4924d30872c2f4b6ba415f8cc40e44cee',
    auspacken: [
      { name: 'sherpa-onnx.node', bytes: 760320, sha256: '8501a425761496a0938d9cb53ee4f012dc69b1dfc4ea26c8fabac1dbf5d785fd' },
      { name: 'sherpa-onnx-c-api.dll', bytes: 5864960, sha256: 'a04ecaa783110bb823e712e0b15f9c38382d793e40410ba9350929b6716c07ec' },
      { name: 'onnxruntime.dll', bytes: 17799168, sha256: '7f66f939a881baf4f46a2216496798edf4a1429878b646d12674aa62f27d8a25' },
      { name: 'onnxruntime_providers_shared.dll', bytes: 104960, sha256: '551d0e1fe4c227d8542314ba718d52f4379e0c7bfe729a37c59833a884e27b4d' }
    ]
  },
  {
    ziel: `${bibOrdner('linux')}/paket.tgz`, plattform: 'linux', bytes: 11957555,
    url: 'https://registry.npmjs.org/sherpa-onnx-linux-x64/-/sherpa-onnx-linux-x64-2.0.4.tgz',
    sha256: '12ea991d3532b9f0780071e52d706ff744b3badacd54600652ea667e9a98c7ab',
    auspacken: [
      { name: 'sherpa-onnx.node', bytes: 1024344, sha256: 'bd5612398515636779d83c6c3a79ea3f81bb0b461b11afdb1884a9b36bdd468b' },
      { name: 'libsherpa-onnx-c-api.so', bytes: 8143624, sha256: 'a90f21e18a473b0d026f8ad4ec8b01f1c4b4e78bb7f6e72aecc34b23f80de448' },
      { name: 'libonnxruntime.so', bytes: 27026609, sha256: '4b3607aebd1784b26b6f9b20e4bd974c7ab8287043e4d095cb7d2cb40b5e566e' }
    ]
  },
  { ziel: 'vad/silero_vad.onnx', bytes: 1807522, sha256: 'a35ebf52fd3ce5f1469b2a36158dba761bc47b973ea3382b3186ca15b1f5af28', url: 'https://huggingface.co/csukuangfj/vad/resolve/fba88cd2e921609e7675c3aaf51e0b9b295da4bc/silero_vad.onnx' },
  { ziel: 'parakeet/tokens.txt', bytes: 93939, sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d', url: `${HF}/tokens.txt` },
  { ziel: 'parakeet/joiner.int8.onnx', bytes: 6355277, sha256: 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98', url: `${HF}/joiner.int8.onnx` },
  { ziel: 'parakeet/decoder.int8.onnx', bytes: 11845274, sha256: '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5', url: `${HF}/decoder.int8.onnx` },
  { ziel: 'parakeet/encoder.int8.onnx', bytes: 653312901, sha256: '75746d7d8c3c386eb12e4a853f97bc821c577f2635aba078777ed3466c5dfd2f', url: `${HF}/encoder.int8.onnx` }
]

/** Namensnennung (CC-BY-4.0 verlangt sie); steht in den Einstellungen bei der Spracherkennung. */
export const SPRACH_LIZENZEN = 'Parakeet TDT 0.6b v3 von NVIDIA (CC-BY-4.0), sherpa-onnx (Apache-2.0), ONNX Runtime von Microsoft (MIT), Silero VAD (MIT)'

/** Gibt es die Bibliothek fuer dieses System? (Windows und Linux, 64-Bit-Intel/AMD) */
export const sprachSystemOk = (plattform: string, arch: string): boolean => arch === 'x64' && (plattform === 'win32' || plattform === 'linux')
/** Was dieses System braucht, in der Reihenfolge des Ladens (kleine Dateien zuerst: ein Fehler zeigt sich frueh). */
export const sprachDateienFuer = (plattform: string, liste: readonly SprachDatei[] = SPRACH_DATEIEN): SprachDatei[] => liste.filter((d) => !d.plattform || d.plattform === plattform)
/** Bytes, die einmal geladen werden. */
export const sprachBytes = (plattform: string, liste: readonly SprachDatei[] = SPRACH_DATEIEN): number => sprachDateienFuer(plattform, liste).reduce((n, d) => n + d.bytes, 0)
/** „683“: Megabyte wie auf der Verpackung (1 MB = 1.000.000 Bytes), fuer Karte und Einstellungen. */
export const megabyte = (bytes: number): string => String(Math.round(bytes / 1e6))

/**
 * Wie viele Rechenfaeden der Erkenner nimmt. Gemessen (Parakeet, Rechenzeit je Sekunde Ton): 1 Faden 0,141 · 2 Faeden 0,077 · 4 Faeden 0,086.
 * Mehr als zwei bringen also nichts, und das Sprachmodell nutzt den Prozessor teils mit (Vorbereiten der Eingabe, Schichten, die nicht auf die
 * Grafikkarte passen). Darum hoechstens zwei, und nie mehr als die Haelfte der Kerne: auf einem PC mit zwei Kernen bleibt einer frei.
 */
export const sprachKerne = (kerne: number): number => Math.max(1, Math.min(2, Math.floor((Number.isFinite(kerne) ? kerne : 2) / 2)))

/** Stand fuer Karte und Einstellungen. */
export interface SprachStand {
  /** false: fuer dieses System gibt es die Bibliothek nicht */
  unterstuetzt: boolean
  /** alles da und geprueft */
  bereit: boolean
  laedt: boolean
  /** Bytes, die schon da sind (fertige Dateien und angefangene) */
  geladen: number
  /** Bytes insgesamt */
  gesamt: number
  /** Platz, den der Ordner gerade belegt */
  belegt: number
  fehler: string | null
}

/** Antwort auf „Aufnahme starten“. */
export type SprachStart = { ok: true; id: number } | { ok: false; grund: 'fehlt' | 'fehler'; text?: string }
/** Vom Hauptprozess ans Fenster. */
export type SprachEreignis =
  | { art: 'stand'; stand: SprachStand }
  /** ein weiterer Abschnitt ist erkannt (waehrend der Aufnahme) */
  | { art: 'teil'; id: number; text: string }
  /** der Erkenner ist weg (abgestuerzt oder beendet), die laufende Aufnahme ist verloren */
  | { art: 'aus'; id: number; text: string }
  /** das Fenster wurde versteckt (Schliessen ins Infofeld): die Aufnahme endet, der Text kommt noch ins Feld */
  | { art: 'beenden'; id: number }
/** Mikrofon laut System: 'gesperrt' = in den Datenschutz-Einstellungen aus. */
export type MikroStatus = 'frei' | 'gesperrt' | 'unbekannt'

/**
 * Erkannten Text an der Schreibmarke einsetzen: vorhandener Text bleibt, Abstaende stimmen. Vor dem Text steht ein Leerzeichen, wenn davor ein
 * Wort oder Satzzeichen endet; danach eines, wenn gleich ein Wort folgt. Am Zeilenanfang und nach einer oeffnenden Klammer keines.
 */
export function sprachEinsatz(vor: string, nach: string, neu: string): string {
  const t = neu.trim()
  if (!t) return ''
  const davor = vor.slice(-1)
  const danach = nach.slice(0, 1)
  const links = davor && !/[\s([{„“"'«/]/.test(davor) ? ' ' : ''
  const rechts = danach && !/[\s.,;:!?)\]}“"'»]/.test(danach) ? ' ' : ''
  return links + t + rechts
}

/** Abschnitte zu einem Text: ein Leerzeichen dazwischen, leere fallen weg. */
export const sprachText = (teile: readonly string[]): string => teile.map((t) => t.trim()).filter(Boolean).join(' ')

/** „0:07“, „12:40“: Dauer der Aufnahme. */
export function sprachZeit(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * Pegel 0..1 aus dem Effektivwert eines Tonstuecks: leise Sprache (rund -50 dB) schlaegt schon sichtbar aus, laute (-10 dB) fuellt den Balken.
 * Stille bleibt 0, damit in einer Sprechpause nichts zuckt.
 */
export function pegelVon(effektiv: number): number {
  if (!(effektiv > 0)) return 0
  const db = 20 * Math.log10(effektiv)
  return Math.max(0, Math.min(1, (db + 55) / 45))
}

/** Satz fuer den Benutzer, wenn das System das Mikrofon sperrt oder keines da ist. name = Fehlername von getUserMedia. */
export function mikroFehlerText(name: string, plattform: string, gesperrt: boolean): string {
  if (gesperrt || name === 'NotAllowedError' || name === 'SecurityError') {
    return plattform === 'win32'
      ? 'Windows lässt Forge nicht ans Mikrofon. Einschalten: Windows-Einstellungen, „Datenschutz und Sicherheit“, „Mikrofon“, dort „Mikrofonzugriff“ und „Desktop-Apps den Zugriff auf Ihr Mikrofon erlauben“.'
      : 'Das System lässt Forge nicht ans Mikrofon. Prüfe in den Systemeinstellungen unter „Datenschutz“, ob Programme das Mikrofon benutzen dürfen.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Kein Mikrofon gefunden. Ist eines angeschlossen und im System eingeschaltet?'
  if (name === 'NotReadableError' || name === 'AbortError') return 'Das Mikrofon antwortet nicht. Benutzt es gerade ein anderes Programm, oder ist es im System stummgeschaltet?'
  return 'Das Mikrofon ließ sich nicht öffnen.'
}

/**
 * Satz, wenn Bibliothek oder Modell sich nicht laden lassen - mit dem Grund, den das System nennt (unter Windows z. B. eine vom Virenscanner
 * angehaltene Datei). Der Grund ist eine Fehlermeldung des Systems, nie Ton oder erkannter Text.
 */
export function startFehlerText(grund: unknown): string {
  const g = String(grund ?? '').split(/\.? Config:/)[0]!.replace(/\s+/g, ' ').trim().slice(0, 200) // sherpa-onnx haengt seine ganze Einstellung an
  return `Die Spracherkennung ließ sich nicht starten${g ? ` (${g})` : ''}. Hilft ein zweiter Versuch nicht: in den Einstellungen unter „Sprechen“ löschen und neu laden.`
}

/** Ton aus dem Fenster in der Form, die der Arbeiter erwartet; null = nicht zu gebrauchen. */
export function tonVon(daten: unknown): Float32Array | null {
  let f: Float32Array | null = null
  if (daten instanceof Float32Array) f = daten
  else if (daten instanceof ArrayBuffer && daten.byteLength % 4 === 0) f = new Float32Array(daten)
  else if (ArrayBuffer.isView(daten) && daten.byteLength % 4 === 0) f = new Float32Array(daten.buffer.slice(daten.byteOffset, daten.byteOffset + daten.byteLength) as ArrayBuffer)
  return f && f.length > 0 && f.length <= TON_MAX_WERTE ? f : null
}
