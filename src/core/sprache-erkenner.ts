// Welle 96: Der Erkenner selbst - nimmt Ton in kleinen Stuecken an, teilt ihn an Sprechpausen und gibt je Abschnitt den Text zurueck.
// Die Bibliothek (sherpa-onnx.node) wird hereingereicht; im Test steht dort ein Schein-Erkenner. Ton liegt nur im Arbeitsspeicher.
import { SPRACH_RATE, STUECK_SEK, VAD_FENSTER, sprachText } from './sprache'

/** Der Teil von sherpa-onnx.node, den Forge benutzt (ohne die JavaScript-Huelle des Pakets). */
export interface SprachBibliothek {
  createOfflineRecognizer(cfg: unknown): unknown
  createOfflineStream(rec: unknown): unknown
  acceptWaveformOffline(stream: unknown, ton: { sampleRate: number; samples: Float32Array }): void
  decodeOfflineStream(rec: unknown, stream: unknown): void
  getOfflineStreamResultAsJson(stream: unknown): string
  createVoiceActivityDetector(cfg: unknown, pufferSek: number): unknown
  voiceActivityDetectorAcceptWaveform(vad: unknown, samples: Float32Array): void
  voiceActivityDetectorIsEmpty(vad: unknown): boolean
  /** zweites Argument false: unter Electron sind Puffer ausserhalb des eigenen Speichers nicht erlaubt */
  voiceActivityDetectorFront(vad: unknown, fremderPuffer: boolean): { samples: Float32Array; start: number }
  voiceActivityDetectorPop(vad: unknown): void
  voiceActivityDetectorFlush(vad: unknown): void
  voiceActivityDetectorReset(vad: unknown): void
}

/**
 * So viel Ton vor dem erkannten Sprechbeginn geht mit in den Abschnitt. Die Sprechpausen-Erkennung schlaegt bei leisen Anfaengen („Ich“, „Der“,
 * „Auf“) erst nach 0,1 bis 0,2 s an; ohne Vorlauf fehlte dann das erste Wort (gemessen im echten Durchlauf: „Button soll grün sein“ statt
 * „Der Button soll grün sein“). Eine Pause zwischen zwei Abschnitten ist mindestens 0,4 s lang, der Vorlauf bleibt also in der Pause.
 */
export const VORLAUF_SEK = 0.25

export interface SprachPfade { encoder: string; decoder: string; joiner: string; tokens: string; vad: string }

export class Erkenner {
  private readonly rec: unknown
  private readonly vad: unknown
  private rest = new Float32Array(0)
  private teile: string[] = []
  /** Die letzten Sekunden Ton im Kreis, damit ein Abschnitt seinen Vorlauf bekommt (siehe VORLAUF_SEK). */
  private readonly kreis = new Float32Array((STUECK_SEK + 5) * SPRACH_RATE)
  /** Abtastwerte seit Beginn der Aufnahme; so zaehlt auch die Sprechpausen-Erkennung (start eines Abschnitts). */
  private gehoert = 0
  /** Ende des vorigen Abschnitts: der Vorlauf greift nie in schon Erkanntes zurueck. */
  private bisher = 0

  constructor(private readonly bib: SprachBibliothek, pfade: SprachPfade, kerne: number) {
    this.rec = bib.createOfflineRecognizer({
      featConfig: { sampleRate: SPRACH_RATE, featureDim: 80 },
      modelConfig: { transducer: { encoder: pfade.encoder, decoder: pfade.decoder, joiner: pfade.joiner }, tokens: pfade.tokens, modelType: 'nemo_transducer', numThreads: kerne, provider: 'cpu', debug: 0 }
    })
    // Einstellungen wie in der Messung: eine Pause ab 0,4 s trennt, kuerzer als 0,25 s gilt nicht als Sprache
    this.vad = bib.createVoiceActivityDetector(
      { sileroVad: { model: pfade.vad, threshold: 0.5, minSilenceDuration: 0.4, minSpeechDuration: 0.25, maxSpeechDuration: STUECK_SEK, windowSize: VAD_FENSTER }, sampleRate: SPRACH_RATE, numThreads: 1, debug: 0 },
      STUECK_SEK * 3
    )
  }

  /** Neue Aufnahme: nichts vom vorigen Mal bleibt. */
  neu(): void {
    this.bib.voiceActivityDetectorReset(this.vad)
    this.rest = new Float32Array(0)
    this.teile = []
    this.gehoert = 0
    this.bisher = 0
  }

  private merke(fenster: Float32Array): void {
    const n = this.kreis.length
    const ab = this.gehoert % n
    const erst = Math.min(fenster.length, n - ab)
    this.kreis.set(fenster.subarray(0, erst), ab)
    if (erst < fenster.length) this.kreis.set(fenster.subarray(erst), 0)
    this.gehoert += fenster.length
  }
  /** Abschnitt samt Vorlauf aus dem Kreis. */
  private mitVorlauf(stueck: Float32Array, start: number): Float32Array {
    const von = Math.max(this.bisher, start - Math.round(VORLAUF_SEK * SPRACH_RATE), this.gehoert - this.kreis.length, 0)
    this.bisher = start + stueck.length
    if (!(von < start) || start > this.gehoert) return stueck
    const aus = new Float32Array(start - von + stueck.length)
    for (let i = von; i < start; i++) aus[i - von] = this.kreis[i % this.kreis.length]!
    aus.set(stueck, start - von)
    return aus
  }

  private erkenne(samples: Float32Array): string {
    const s = this.bib.createOfflineStream(this.rec)
    this.bib.acceptWaveformOffline(s, { sampleRate: SPRACH_RATE, samples })
    this.bib.decodeOfflineStream(this.rec, s)
    try { return String((JSON.parse(this.bib.getOfflineStreamResultAsJson(s)) as { text?: unknown }).text ?? '').trim() } catch { return '' }
  }

  /** Fertige Abschnitte abholen und erkennen. */
  private fertige(): string[] {
    const neu: string[] = []
    while (!this.bib.voiceActivityDetectorIsEmpty(this.vad)) {
      const vorn = this.bib.voiceActivityDetectorFront(this.vad, false)
      const stueck = this.mitVorlauf(Float32Array.from(vorn.samples), Number(vorn.start) || 0)
      this.bib.voiceActivityDetectorPop(this.vad)
      const text = this.erkenne(stueck)
      if (text) { neu.push(text); this.teile.push(text) }
    }
    return neu
  }

  /** Ein Stueck Ton (16 kHz, ein Kanal). Liefert die Abschnitte, die damit fertig wurden - meist keinen. */
  ton(samples: Float32Array): string[] {
    let alles = samples
    if (this.rest.length) { alles = new Float32Array(this.rest.length + samples.length); alles.set(this.rest); alles.set(samples, this.rest.length) }
    const neu: string[] = []
    let i = 0
    for (; i + VAD_FENSTER <= alles.length; i += VAD_FENSTER) {
      const fenster = alles.subarray(i, i + VAD_FENSTER)
      this.merke(fenster)
      this.bib.voiceActivityDetectorAcceptWaveform(this.vad, fenster)
      neu.push(...this.fertige())
    }
    this.rest = alles.slice(i)
    return neu
  }

  /** Aufnahme zu Ende: was noch offen ist, wird erkannt. Liefert den ganzen Text. */
  ende(): string {
    if (this.rest.length) { const voll = new Float32Array(VAD_FENSTER); voll.set(this.rest); this.merke(voll); this.bib.voiceActivityDetectorAcceptWaveform(this.vad, voll); this.rest = new Float32Array(0) }
    this.fertige()
    this.bib.voiceActivityDetectorFlush(this.vad)
    this.fertige()
    const text = sprachText(this.teile)
    this.neu()
    return text
  }
}

/** Nachrichten an den Arbeiter (utilityProcess) ... */
export type AnArbeiter =
  | { art: 'start'; id: number; bibliothek: string; pfade: SprachPfade; kerne: number }
  | { art: 'ton'; id: number; samples: Float32Array }
  | { art: 'ende'; id: number; verwerfen?: boolean }
/** ... und von ihm zurueck. */
export type VomArbeiter =
  | { art: 'teil'; id: number; text: string }
  | { art: 'fertig'; id: number; text: string }
  | { art: 'fehler'; id: number; text: string }

/**
 * Ablauf im Arbeiter, ohne Electron: laedt die Bibliothek beim ersten „start“ (nicht frueher), haelt das Modell danach im Speicher.
 * Ton einer anderen Aufnahme als der laufenden wird verworfen.
 */
export function arbeiterAblauf(lade: (datei: string) => SprachBibliothek, sende: (m: VomArbeiter) => void): (m: AnArbeiter) => void {
  let erkenner: Erkenner | null = null
  let laeuft: number | null = null
  return (m) => {
    try {
      if (m.art === 'start') {
        erkenner ??= new Erkenner(lade(m.bibliothek), m.pfade, m.kerne)
        erkenner.neu()
        laeuft = m.id
      } else if (m.art === 'ton') {
        if (m.id !== laeuft || !erkenner) return
        for (const text of erkenner.ton(m.samples)) sende({ art: 'teil', id: m.id, text })
      } else if (m.art === 'ende') {
        if (m.id !== laeuft || !erkenner) { sende({ art: 'fertig', id: m.id, text: '' }); return }
        laeuft = null
        if (m.verwerfen) { erkenner.neu(); sende({ art: 'fertig', id: m.id, text: '' }) } else sende({ art: 'fertig', id: m.id, text: erkenner.ende() })
      }
    } catch (e) {
      if (m.art !== 'ton' || m.id === laeuft) sende({ art: 'fehler', id: m.id, text: e instanceof Error ? e.message : String(e) })
      laeuft = null
    }
  }
}
