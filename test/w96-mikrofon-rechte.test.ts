// Welle 96: Ans Mikrofon darf nur die Oberfläche von Forge selbst, und die Kanäle der Spracherkennung gibt es nicht über den Fernzugriff.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC } from '../src/core/ipc-channels'
import { mikroFehlerText, startFehlerText } from '../src/core/sprache'
import { rechtErlaubt, type RechteFrage } from '../src/main/sprache-rechte'
import { ALLOWED_CALLS, FORWARD_EVENTS } from '../src/main/remote'

const SEITE = 'file:///C:/Programme/Forge/resources/app.asar/out/renderer/index.html'
const forge: RechteFrage = { recht: 'media', forge: true, hauptrahmen: true, adresse: SEITE, seite: SEITE, arten: ['audio'] }
const quelle = (n: string): string => readFileSync(join(import.meta.dirname, '..', n), 'utf8')

describe('Mikrofon-Freigabe', () => {
  it('das Forge-Fenster selbst darf Ton aufnehmen', () => {
    expect(rechtErlaubt(forge)).toBe(true)
    expect(rechtErlaubt({ ...forge, adresse: `${SEITE}#chat` })).toBe(true)
    expect(rechtErlaubt({ ...forge, adresse: 'http://localhost:5173/', seite: 'http://localhost:5173/' })).toBe(true) // Entwicklung
  })
  it('alles andere nicht: fremdes Fenster, eingebetteter Rahmen, fremde Adresse, Kamera', () => {
    expect(rechtErlaubt({ ...forge, forge: false })).toBe(false)
    expect(rechtErlaubt({ ...forge, hauptrahmen: false })).toBe(false)
    expect(rechtErlaubt({ ...forge, adresse: 'http://localhost:3000/' })).toBe(false)
    expect(rechtErlaubt({ ...forge, adresse: 'https://example.com/' })).toBe(false)
    expect(rechtErlaubt({ ...forge, adresse: '' })).toBe(false)
    expect(rechtErlaubt({ ...forge, arten: ['video'] })).toBe(false)
    expect(rechtErlaubt({ ...forge, arten: ['audio', 'video'] })).toBe(false)
    expect(rechtErlaubt({ ...forge, arten: [] })).toBe(false)
  })
  it('andere Rechte des Forge-Fensters bleiben, wie sie waren', () => {
    for (const recht of ['clipboard-sanitized-write', 'notifications', 'fullscreen']) expect(rechtErlaubt({ ...forge, recht, arten: [] })).toBe(true)
  })
  it('die Sitzung des Fensters bekommt die Regel beim Start; Vorschau und unsichtbare Fenster lehnen weiter alles ab', () => {
    expect(quelle('src/main/index.ts')).toMatch(/bewacheMikrofon\(session\.defaultSession\)/)
    const wache = quelle('src/main/preview-guard.ts')
    expect(wache).toContain('s.setPermissionRequestHandler((_wc, _p, cb) => cb(false))')
    expect(wache).toContain('s.setPermissionCheckHandler(() => false)')
    // die Seite der Oberfläche lädt weiter nur Eigenes (das Ton-Skript liegt neben ihr)
    expect(quelle('src/renderer/index.html')).toContain(`content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:"`)
  })
  it('gesperrt oder kein Mikrofon: ein Satz, der sagt, wo man es einschaltet', () => {
    expect(mikroFehlerText('NotAllowedError', 'win32', false)).toMatch(/Windows-Einstellungen, „Datenschutz und Sicherheit“, „Mikrofon“/)
    expect(mikroFehlerText('NotReadableError', 'win32', true)).toMatch(/Desktop-Apps den Zugriff auf Ihr Mikrofon erlauben/)
    expect(mikroFehlerText('NotAllowedError', 'linux', false)).toMatch(/Systemeinstellungen/)
    expect(mikroFehlerText('NotFoundError', 'win32', false)).toMatch(/Kein Mikrofon gefunden/)
    expect(mikroFehlerText('NotReadableError', 'linux', false)).toMatch(/antwortet nicht/)
    expect(mikroFehlerText('', 'linux', false)).toMatch(/ließ sich nicht öffnen/)
  })
})

describe('Kanäle der Spracherkennung', () => {
  const kanaele = Object.entries(IPC).filter(([k]) => k.startsWith('SPRACHE_')).map(([, v]) => v as string)
  it('nicht über den Fernzugriff: weder Aufrufe noch Ereignisse', () => {
    expect(kanaele.length).toBeGreaterThanOrEqual(10)
    for (const k of kanaele) { expect(ALLOWED_CALLS.has(k)).toBe(false); expect(FORWARD_EVENTS.has(k)).toBe(false) }
  })
  it('Ereignisse gehen nur an Forge-Fenster, nie über den Verteiler an die App; der Arbeiter schreibt und protokolliert nichts', () => {
    const wire = quelle('src/main/sprache-wire.ts')
    expect(wire).not.toMatch(/\bbroadcast\(|emitToSinks/)
    expect(wire).toContain("stdio: 'ignore'")
    for (const datei of ['src/main/sprache-arbeiter.ts', 'src/core/sprache-erkenner.ts', 'src/renderer/public/sprache-worklet.js', 'src/renderer/src/lib/mikro.ts']) {
      const code = quelle(datei).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
      expect(code, datei).not.toMatch(/writeFile|appendFile|createWriteStream|console\.|MediaRecorder|localStorage\.setItem\([^S]|fetch\(|XMLHttpRequest|WebSocket/)
    }
  })
  it('lässt sich die Bibliothek nicht laden, nennt der Satz den Grund des Systems - kurz, ohne die angehängte Einstellung', () => {
    expect(startFehlerText('The specified module could not be found.')).toBe('Die Spracherkennung ließ sich nicht starten (The specified module could not be found.). Hilft ein zweiter Versuch nicht: in den Einstellungen unter „Sprechen“ löschen und neu laden.')
    expect(startFehlerText('Failed to create offline recognizer. Config: { "featConfig": { "sampleRate": 16000 } }')).toContain('(Failed to create offline recognizer)')
    expect(startFehlerText('x'.repeat(900)).length).toBeLessThan(420)
    expect(startFehlerText('')).toMatch(/nicht starten\. Hilft/)
  })
  it('wird das Fenster versteckt (Schließen ins Infofeld), endet die Aufnahme: das Mikrofon bleibt nie unsichtbar offen', () => {
    const wire = quelle('src/main/sprache-wire.ts')
    expect(wire).toMatch(/\.on\('hide', \(\) => \{ if \(aufnahme\?\.wc === wc\) sende\(wc, \{ art: 'beenden', id: aufnahme\.id \}\) \}\)/)
    expect(quelle('src/renderer/src/lib/mikro.ts')).toMatch(/addEventListener\('ended'/) // abgezogenes Mikrofon
  })
  it('der Arbeiter startet nicht mit Forge: erst „Aufnahme starten“ erzeugt ihn', () => {
    const wire = quelle('src/main/sprache-wire.ts')
    expect(wire.match(/utilityProcess\.fork\(/g)).toHaveLength(1)
    expect(wire.match(/starteKind\(\)/g)).toHaveLength(2) // Definition und der eine Aufruf in SPRACHE_START
    expect(quelle('src/main/index.ts')).not.toMatch(/starteKind|sprache-arbeiter/)
  })
})
