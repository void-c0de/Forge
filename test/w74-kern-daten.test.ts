// Welle 74: Angefangene Nachrichten und die Zeitleiste der Vorschau nach einem Absturz oder waehrend ein anderes Programm die Datei haelt.
// Nur erfundene Daten in Temp-Ordnern.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const h = vi.hoisted(() => ({ dir: '', gesperrt: '' }))
vi.mock('node:fs', async (orig) => {
  const m = await orig<typeof import('node:fs')>()
  return { ...m, readFileSync: ((p: string, o: never) => { if (h.gesperrt && String(p).endsWith(h.gesperrt)) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return m.readFileSync(p, o) }) as typeof m.readFileSync }
})
import { ENTWUERFE_DATEI, ENTWURF_NEUER_VERSUCH_MS, entwuerfeHinweis, entwuerfeText, ladeEntwuerfe, ladeEntwuerfeGeduldig, speichereEntwurf } from '../src/main/entwuerfe'
import { VorschauVerlauf } from '../src/main/preview-verlauf'

beforeEach(() => { h.dir = mkdtempSync(join(tmpdir(), 'forge-w74-daten-')); h.gesperrt = '' })
afterEach(() => { h.gesperrt = ''; vi.useRealTimers(); rmSync(h.dir, { recursive: true, force: true }) })
const alle = (): Record<string, { text?: string }> => ladeEntwuerfe(h.dir, () => true)
const datei = (): string => join(h.dir, ENTWUERFE_DATEI)

describe('Angefangene Nachrichten', () => {
  it('beschaedigte Datei (Stromausfall): sie kommt zur Seite, der Benutzer erfaehrt es einmal, Neues wird gespeichert', () => {
    speichereEntwurf(h.dir, 'a', { text: 'langer angefangener Text' })
    speichereEntwurf(h.dir, 'b', { text: 'zweiter' })
    writeFileSync(datei(), readFileSync(datei(), 'utf8').slice(0, -4))
    const hinweis = entwuerfeHinweis(h.dir)!
    expect(hinweis).toContain('beschädigt')
    speichereEntwurf(h.dir, 'b', { text: 'zweiter!' })
    const seite = readdirSync(h.dir).find((f) => f.includes('.kaputt-'))!
    expect(hinweis).toContain(join(h.dir, seite))
    expect(readFileSync(join(h.dir, seite), 'utf8')).toContain('langer angefangener Text')
    expect(entwuerfeText(h.dir)).toContain('langer angefangener Text') // Bilder daraus bleiben liegen
    expect(alle()).toEqual({ b: { text: 'zweiter!' } })
    expect(entwuerfeHinweis(h.dir)).toBeNull()
  })
  it('gerade gesperrt: nichts wird ueberschrieben, das Neue kommt nach, sobald es geht', () => {
    vi.useFakeTimers()
    speichereEntwurf(h.dir, 'a', { text: 'alt' })
    speichereEntwurf(h.dir, 'weg', { text: 'x' })
    h.gesperrt = ENTWUERFE_DATEI
    speichereEntwurf(h.dir, 'b', { text: 'neu' })
    speichereEntwurf(h.dir, 'weg', {})
    vi.advanceTimersByTime(ENTWURF_NEUER_VERSUCH_MS)
    expect(() => alle()).toThrow()
    h.gesperrt = ''
    expect(JSON.parse(readFileSync(datei(), 'utf8'))).toEqual({ a: { text: 'alt' }, weg: { text: 'x' } })
    expect(alle()).toEqual({ a: { text: 'alt' }, b: { text: 'neu' } })
    vi.advanceTimersByTime(ENTWURF_NEUER_VERSUCH_MS)
    expect(JSON.parse(readFileSync(datei(), 'utf8'))).toEqual({ a: { text: 'alt' }, b: { text: 'neu' } })
    expect(vi.getTimerCount()).toBe(0) // danach laeuft keine Uhr mehr
  })
  it('beim Start kurz gesperrt: wartet, statt mit leeren Feldern zu beginnen', async () => {
    speichereEntwurf(h.dir, 'a', { text: 'alt' })
    h.gesperrt = ENTWUERFE_DATEI
    setTimeout(() => { h.gesperrt = '' }, 100)
    expect(await ladeEntwuerfeGeduldig(h.dir, () => true)).toEqual({ a: { text: 'alt' } })
  })
})

describe('Zeitleiste der Vorschau', () => {
  const a = (): string => join(h.dir, 'app/a.txt')
  const anfang = (): VorschauVerlauf => {
    mkdirSync(join(h.dir, 'app'))
    writeFileSync(a(), 'eins eins eins')
    const v = new VorschauVerlauf(() => join(h.dir, 'vorschau'))
    v.schritt('chat', { dateien: [a()], name: 'a', vorher: () => Buffer.from('vorher vorher vorher') })
    writeFileSync(a(), 'zwei zwei zwei')
    v.schritt('chat', { dateien: [a()], name: 'b' })
    return v
  }
  const kuerze = (v: VorschauVerlauf): void => { for (const f of readdirSync(v.ordner('chat')).filter((x) => x.endsWith('.dat'))) writeFileSync(join(v.ordner('chat'), f), readFileSync(join(v.ordner('chat'), f)).subarray(0, 4)) }
  it('halb geschriebener Inhalt (Absturz, Platte voll) wird nie in das Projekt zurueckgeschrieben', () => {
    const v = anfang()
    kuerze(v)
    const r = v.zurueck('chat', v.punkte('chat')[1]!.id, () => true)
    expect(readFileSync(a(), 'utf8')).toBe('zwei zwei zwei')
    expect(r.konflikte).toEqual([a()])
  })
  it('kommt derselbe Inhalt noch einmal, wird die halbe Datei ersetzt', () => {
    const v = anfang()
    kuerze(v)
    writeFileSync(a(), 'eins eins eins')
    v.schritt('chat', { dateien: [a()], name: 'c' })
    writeFileSync(a(), 'drei drei drei')
    v.schritt('chat', { dateien: [a()], name: 'd' })
    const r = v.zurueck('chat', v.punkte('chat').find((p) => p.t === 'c')!.id, () => true)
    expect(r.konflikte).toEqual([])
    expect(readFileSync(a(), 'utf8')).toBe('eins eins eins')
    expect(readdirSync(v.ordner('chat')).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })
})
