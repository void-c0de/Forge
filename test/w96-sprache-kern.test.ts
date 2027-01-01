// Welle 96: Sprechen statt tippen - die feste Liste der Dateien, das Einsetzen an der Schreibmarke und der Erkenner mit einem Schein-Erkenner
// (keine Bibliothek, kein Modell, kein Ton von Menschen: nur Zahlenreihen).
import { describe, expect, it } from 'vitest'
import { megabyte, pegelVon, SPRACH_DATEIEN, SPRACH_RATE, sprachBytes, sprachDateienFuer, sprachEinsatz, sprachKerne, sprachSystemOk, sprachText, sprachZeit, STUECK_SEK, tonVon, TON_MAX_WERTE, VAD_FENSTER } from '../src/core/sprache'
import { arbeiterAblauf, Erkenner, VORLAUF_SEK, type AnArbeiter, type SprachBibliothek, type VomArbeiter } from '../src/core/sprache-erkenner'

/**
 * Schein-Erkenner: „Sprache“ ist alles ab 0,1 Ausschlag; nach 13 stillen Fenstern (0,4 s) endet ein Abschnitt. Wie die echte Sprechpausen-
 * Erkennung schlaegt er erst bei lauten Fenstern an - ein leiser Anfang (0,05) davor gehoert nicht zum Abschnitt. Der „Text“ eines
 * Abschnitts nennt seine Laenge in Abtastwerten und seinen ersten Wert.
 */
function schein(): SprachBibliothek & { erkannt: Float32Array[]; geladen: number } {
  let puffer: number[] = []
  let start = -1
  let still = 0
  let gehoert = 0
  const fertig: { samples: Float32Array; start: number }[] = []
  const zu = (): void => { if (start >= 0) { fertig.push({ samples: Float32Array.from(puffer), start }); puffer = []; start = -1; still = 0 } }
  const bib = {
    erkannt: [] as Float32Array[],
    geladen: 0,
    createOfflineRecognizer: () => { bib.geladen++; return {} },
    createOfflineStream: () => ({ samples: new Float32Array(0) }),
    acceptWaveformOffline: (s: unknown, ton: { sampleRate: number; samples: Float32Array }) => { (s as { samples: Float32Array }).samples = ton.samples },
    decodeOfflineStream: (_r: unknown, s: unknown) => { bib.erkannt.push((s as { samples: Float32Array }).samples) },
    getOfflineStreamResultAsJson: (s: unknown) => { const x = (s as { samples: Float32Array }).samples; return JSON.stringify({ text: x.some((v) => Math.abs(v) >= 0.1) ? ` ${x.length}:${x[0]!.toFixed(2)} ` : '' }) },
    createVoiceActivityDetector: () => ({}),
    voiceActivityDetectorAcceptWaveform: (_v: unknown, f: Float32Array) => {
      if (f.length !== VAD_FENSTER) throw new Error(`Fenster hat ${f.length} Werte`)
      const laut = f.some((v) => Math.abs(v) >= 0.1)
      if (laut) { if (start < 0) start = gehoert; still = 0 } else if (start >= 0) still++
      if (start >= 0) puffer.push(...f)
      gehoert += f.length
      if (start >= 0 && still >= 13) zu()
    },
    voiceActivityDetectorIsEmpty: () => fertig.length === 0,
    voiceActivityDetectorFront: (_v: unknown, fremd: boolean) => { if (fremd !== false) throw new Error('External buffers are not allowed'); return fertig[0]! },
    voiceActivityDetectorPop: () => { fertig.shift() },
    voiceActivityDetectorFlush: () => zu(),
    voiceActivityDetectorReset: () => { puffer = []; start = -1; still = 0; gehoert = 0; fertig.length = 0 }
  }
  return bib
}
const PFADE = { encoder: 'e', decoder: 'd', joiner: 'j', tokens: 't', vad: 'v' }
const ton = (sek: number, wert: number): Float32Array => new Float32Array(Math.round(sek * SPRACH_RATE)).fill(wert)
const reihe = (...teile: Float32Array[]): Float32Array => { const aus = new Float32Array(teile.reduce((n, t) => n + t.length, 0)); let i = 0; for (const t of teile) { aus.set(t, i); i += t.length } return aus }
/** Wie das Fenster: alle 100 ms ein Stueck. */
const inStuecken = (alles: Float32Array, n = 1600): Float32Array[] => { const aus: Float32Array[] = []; for (let i = 0; i < alles.length; i += n) aus.push(alles.slice(i, i + n)); return aus }

describe('Was Forge lädt', () => {
  it('nur feste Adressen bei Hugging Face und der npm-Registry, jede mit Größe und SHA-256', () => {
    for (const d of SPRACH_DATEIEN) {
      const u = new URL(d.url)
      expect(u.protocol).toBe('https:')
      expect(['huggingface.co', 'registry.npmjs.org']).toContain(u.host)
      expect(d.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(d.bytes).toBeGreaterThan(1000)
      expect(d.ziel).not.toMatch(/\.\.|^\/|\\/)
      // Hugging Face: feste Revision (40 Zeichen), kein „main“ - der Inhalt kann sich nicht still ändern
      if (u.host === 'huggingface.co') expect(u.pathname).toMatch(/\/resolve\/[0-9a-f]{40}\//)
      else expect(u.pathname).toMatch(/-2\.0\.4\.tgz$/)
      for (const p of d.auspacken ?? []) { expect(p.sha256).toMatch(/^[0-9a-f]{64}$/); expect(p.name).toMatch(/^[\w.-]+$/) }
    }
  })
  it('Windows lädt 683 MB (im erlaubten Rahmen), je System nur die eigene Bibliothek', () => {
    expect(megabyte(sprachBytes('win32'))).toBe('683')
    expect(sprachBytes('win32')).toBeLessThan(700e6)
    expect(megabyte(sprachBytes('linux'))).toBe('685')
    expect(sprachDateienFuer('win32').map((d) => d.ziel)).toEqual(['bib-win-x64/paket.tgz', 'vad/silero_vad.onnx', 'parakeet/tokens.txt', 'parakeet/joiner.int8.onnx', 'parakeet/decoder.int8.onnx', 'parakeet/encoder.int8.onnx'])
    expect(sprachDateienFuer('linux')[0]!.ziel).toBe('bib-linux-x64/paket.tgz')
    expect(sprachDateienFuer('win32')[0]!.auspacken!.map((p) => p.name)).toEqual(['sherpa-onnx.node', 'sherpa-onnx-c-api.dll', 'onnxruntime.dll', 'onnxruntime_providers_shared.dll'])
    expect([sprachSystemOk('win32', 'x64'), sprachSystemOk('linux', 'x64'), sprachSystemOk('darwin', 'arm64'), sprachSystemOk('win32', 'arm64')]).toEqual([true, true, false, false])
  })
  it('höchstens zwei Rechenfäden, auf zwei Kernen nur einer', () => {
    expect([1, 2, 4, 6, 8, 16, 32].map(sprachKerne)).toEqual([1, 1, 2, 2, 2, 2, 2])
    expect(sprachKerne(Number.NaN)).toBe(1)
  })
})

describe('Text an der Schreibmarke', () => {
  it('vorhandener Text bleibt, die Abstände stimmen', () => {
    expect(sprachEinsatz('', '', ' Mach den Button größer. ')).toBe('Mach den Button größer.')
    expect(sprachEinsatz('Hallo', '', 'wie geht es?')).toBe(' wie geht es?')
    expect(sprachEinsatz('Hallo ', '', 'wie geht es?')).toBe('wie geht es?')
    expect(sprachEinsatz('Anfang ', ' Ende', 'Mitte')).toBe('Mitte')
    expect(sprachEinsatz('Anfang', 'Ende', 'Mitte')).toBe(' Mitte ')
    expect(sprachEinsatz('Zeile eins\n', '', 'Zeile zwei')).toBe('Zeile zwei')
    expect(sprachEinsatz('(', ')', 'in Klammern')).toBe('in Klammern')
    expect(sprachEinsatz('Satz.', '', 'Noch einer.')).toBe(' Noch einer.')
    expect(sprachEinsatz('Wort', ', danach', 'dazu')).toBe(' dazu')
    expect(sprachEinsatz('egal', 'egal', '   ')).toBe('')
  })
  it('Abschnitte, Zeit, Pegel', () => {
    expect(sprachText([' Eins. ', '', 'Zwei.'])).toBe('Eins. Zwei.')
    expect([0, 7_400, 65_000, 754_000].map(sprachZeit)).toEqual(['0:00', '0:07', '1:05', '12:34'])
    expect(pegelVon(0)).toBe(0)
    expect(pegelVon(0.0001)).toBe(0) // Raumrauschen: nichts zuckt
    expect(pegelVon(0.003)).toBeGreaterThan(0.05) // leise Sprache schlägt schon aus
    expect(pegelVon(0.3)).toBeGreaterThan(0.95)
    expect(pegelVon(5)).toBe(1)
  })
  it('Ton aus dem Fenster: nur Zahlenreihen in vernünftiger Länge kommen durch', () => {
    expect(tonVon(new Float32Array(1600))?.length).toBe(1600)
    expect(tonVon(new Float32Array(1600).buffer)?.length).toBe(1600)
    expect(tonVon(new Uint8Array(6400))?.length).toBe(1600)
    expect(tonVon(new Float32Array(0))).toBeNull()
    expect(tonVon(new Float32Array(TON_MAX_WERTE + 1))).toBeNull()
    expect(tonVon(new Uint8Array(7))).toBeNull()
    expect(tonVon('ton')).toBeNull()
    expect(tonVon({ length: 5 })).toBeNull()
  })
})

describe('Erkenner (Schein-Bibliothek)', () => {
  it('teilt an Sprechpausen, der Text kommt abschnittsweise, am Ende der ganze', () => {
    const bib = schein()
    const e = new Erkenner(bib, PFADE, 2)
    const alles = reihe(ton(1, 0), ton(2, 0.5), ton(1, 0), ton(3, 0.3), ton(0.2, 0))
    const neu: string[][] = []
    for (const s of inStuecken(alles)) neu.push(e.ton(s))
    const teile = neu.flat()
    expect(teile).toHaveLength(1) // der zweite Abschnitt ist noch offen: die Pause danach ist zu kurz
    expect(neu.findIndex((x) => x.length)).toBeLessThan(40) // kam waehrend der Aufnahme, nicht erst am Ende
    const text = e.ende()
    expect(text.split(' ')).toHaveLength(2)
    expect(text.startsWith(teile[0]!)).toBe(true)
    // Stücke von 100 ms passen nicht auf die Fenster der Sprechpausen-Erkennung (512 Werte): nichts geht verloren, nichts doppelt
    const laenge = bib.erkannt.reduce((n, s) => n + s.length, 0)
    expect(laenge).toBeGreaterThan(5 * SPRACH_RATE)
    expect(laenge).toBeLessThan(6.5 * SPRACH_RATE)
  })
  it('Vorlauf: ein leiser Anfang vor dem erkannten Sprechbeginn geht mit, aber nie Ton aus dem vorigen Abschnitt', () => {
    const bib = schein()
    const e = new Erkenner(bib, PFADE, 2)
    // 1 s Stille, 0,2 s leiser Anfang (unter der Schwelle), 1 s laut, 0,6 s Pause, dann gleich wieder laut
    for (const s of inStuecken(reihe(ton(1, 0), ton(0.2, 0.05), ton(1, 0.5), ton(0.6, 0), ton(1, 0.7), ton(1, 0)))) e.ton(s)
    e.ende()
    const [a, b] = bib.erkannt
    const vorlauf = Math.round(VORLAUF_SEK * SPRACH_RATE)
    expect(a!.filter((v) => Math.abs(v - 0.05) < 1e-6)).toHaveLength(0.2 * SPRACH_RATE) // der ganze leise Anfang ist dabei
    expect(a!.findIndex((v) => v >= 0.5)).toBeGreaterThan(0.2 * SPRACH_RATE)
    expect(a!.findIndex((v) => v >= 0.5)).toBeLessThanOrEqual(vorlauf + VAD_FENSTER)
    expect(b!.findIndex((v) => v > 0.6)).toBeLessThanOrEqual(vorlauf + VAD_FENSTER)
    expect([...b!.subarray(0, b!.findIndex((v) => v > 0.6))].every((v) => v === 0)).toBe(true) // nur Pause davor, nichts vom ersten Abschnitt
  })
  it('lange Aufnahme (vier Minuten): Speicher im Kreis, jeder Abschnitt wird erkannt', () => {
    const bib = schein()
    const e = new Erkenner(bib, PFADE, 1)
    let teile = 0
    for (let i = 0; i < 48; i++) for (const s of inStuecken(reihe(ton(4, 0.4), ton(1, 0)))) teile += e.ton(s).length
    expect(teile).toBe(48)
    expect(e.ende().split(' ')).toHaveLength(48) // am Ende der ganze Text
    expect(bib.erkannt.every((s) => s.length < 5 * SPRACH_RATE)).toBe(true)
    expect(STUECK_SEK).toBe(25)
  })
  it('Stille und Rauschen ergeben leeren Text; eine neue Aufnahme beginnt leer', () => {
    const bib = schein()
    const e = new Erkenner(bib, PFADE, 2)
    for (const s of inStuecken(ton(5, 0.01))) expect(e.ton(s)).toEqual([])
    expect(e.ende()).toBe('')
    e.ton(ton(1, 0.5))
    e.neu()
    expect(e.ende()).toBe('')
  })
})

describe('Ablauf im Arbeiter', () => {
  const lauf = (): { bib: ReturnType<typeof schein>; geladen: string[]; aus: VomArbeiter[]; an: (m: AnArbeiter) => void } => {
    const bib = schein()
    const geladen: string[] = []
    const aus: VomArbeiter[] = []
    return { bib, geladen, aus, an: arbeiterAblauf((datei) => { geladen.push(datei); return bib }, (m) => aus.push(m)) }
  }
  const start = (id: number): AnArbeiter => ({ art: 'start', id, bibliothek: '/daten/sprache/bib/sherpa-onnx.node', pfade: PFADE, kerne: 2 })
  it('lädt die Bibliothek erst beim ersten Start und nur einmal, mit vollem Pfad', () => {
    const l = lauf()
    expect(l.geladen).toEqual([])
    l.an(start(1))
    l.an({ art: 'ende', id: 1 })
    l.an(start(2))
    expect(l.geladen).toEqual(['/daten/sprache/bib/sherpa-onnx.node'])
    expect(l.bib.geladen).toBe(1)
  })
  it('Ton, Abschnitte, Ende; Ton einer anderen Aufnahme zählt nicht', () => {
    const l = lauf()
    l.an(start(7))
    l.an({ art: 'ton', id: 6, samples: ton(3, 0.9) }) // alte Aufnahme
    for (const s of inStuecken(reihe(ton(1, 0.5), ton(1, 0), ton(1, 0.5)))) l.an({ art: 'ton', id: 7, samples: s })
    expect(l.aus.map((m) => m.art)).toEqual(['teil'])
    l.an({ art: 'ende', id: 7 })
    const fertig = l.aus.at(-1)!
    expect(fertig).toMatchObject({ art: 'fertig', id: 7 })
    expect(fertig.text.split(' ')).toHaveLength(2)
    expect(l.bib.erkannt.every((s) => s.length < 2 * SPRACH_RATE)).toBe(true)
  })
  it('Verwerfen gibt nichts zurück und lässt nichts liegen', () => {
    const l = lauf()
    l.an(start(1))
    l.an({ art: 'ton', id: 1, samples: ton(2, 0.5) })
    l.an({ art: 'ende', id: 1, verwerfen: true })
    expect(l.aus).toEqual([{ art: 'fertig', id: 1, text: '' }])
    l.an(start(2))
    l.an({ art: 'ende', id: 2 })
    expect(l.aus.at(-1)).toEqual({ art: 'fertig', id: 2, text: '' })
    l.an({ art: 'ende', id: 99 }) // unbekannt: antwortet trotzdem, niemand wartet ewig
    expect(l.aus.at(-1)).toEqual({ art: 'fertig', id: 99, text: '' })
  })
  it('lässt sich die Bibliothek nicht laden, kommt ein Fehler statt eines Absturzes', () => {
    const aus: VomArbeiter[] = []
    const an = arbeiterAblauf(() => { throw new Error('Datei fehlt') }, (m) => aus.push(m))
    an(start(1))
    expect(aus).toEqual([{ art: 'fehler', id: 1, text: 'Datei fehlt' }])
    an({ art: 'ton', id: 1, samples: ton(1, 0.5) })
    expect(aus).toHaveLength(1)
  })
})
