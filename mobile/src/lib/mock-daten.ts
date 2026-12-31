// Erfundene Daten fuer ?mock=1: derselbe Beispiel-Chat wie in der Vorlage, mit Unterschieden, Bildern und Messwerten, wie der PC sie schickt.
import type { SeitenStand, SeitenTat } from '../../../src/core/handy-seite'
import type { BgTaskInfo, ChatMessage, MemoryPoint, SessionRunRecord, StepDiff } from './types'

const M = 60_000
const diff = (path: string, added: number, removed: number, z: string[], kind: StepDiff['kind'] = 'modified'): StepDiff => ({ path, kind, added, removed, lines: z.map((t) => ({ k: t[0] as ' ' | '+' | '-', t: t.slice(2) })) })

export function beispielChat(jetzt: number): { messages: ChatMessage[]; runRecords: Record<string, SessionRunRecord> } {
  let nr = 0
  let t = jetzt - 22 * M
  const m: ChatMessage[] = []
  const sag = (role: 'user' | 'assistant', content: string, x: Partial<ChatMessage> = {}): void => { m.push({ role, content, createdAt: (t += 4000), ...x }) }
  const werk = (vor: Partial<ChatMessage> & { content?: string }, l: [string, Record<string, unknown>, string, Partial<ChatMessage>?][]): void => {
    const ids = l.map(() => `d${++nr}`)
    sag('assistant', vor.content ?? '', { ...vor, toolCalls: l.map(([name, a], i) => ({ id: ids[i]!, name, arguments: a })) })
    l.forEach(([name, , aus, x], i) => m.push({ role: 'tool', toolCallId: ids[i], toolName: name, ok: true, content: aus, createdAt: (t += 2500), ms: 40, ...x }))
  }
  sag('user', 'Im Stundenverlauf fehlt am 29. März eine Stunde, und danach ist alles verschoben. Finde das und bau einen Test dafür.', { runId: 'd-r1', delivery: 'read' })
  werk({ ms: 6000, reasoning: 'Am 29. März 2026 ist Zeitumstellung. Um 2 Uhr springt die Uhr auf 3 Uhr, der Tag hat nur 23 Stunden. Wenn der Code immer 24 Stunden zählt, verrutscht alles danach.\n\nZuerst die Stellen suchen, die Stunden zählen.' }, [
    ['read_file', { path: 'src/zeit.ts' }, 'src/zeit.ts (Zeilen 37-47 von 148)\n37| export function stunden(tag: string, zone: string) {\n38|   const liste: Stunde[] = []\n39|   for (let i = 0; i < 24; i++) {\n40|     const d = new Date(tag)\n41|     d.setHours(i)\n42|     liste.push({\n43|       t: d.getTime(),\n44|       uhr: d.getHours()\n45|     })\n46|   }\n47|   return liste'],
    ['read_file', { path: 'src/verlauf.ts' }, 'src/verlauf.ts (Zeilen 86-89 von 201)\n86| export function ausschnitt(liste: Stunde[]) {\n87|   const jetzt = new Date()\n88|   const i = jetzt.getHours()\n89|   const ab = liste.slice(i)'],
    ['read_file', { path: 'src/stunden.ts' }, 'Fehler: Datei nicht gefunden: src/stunden.ts', { ok: false }],
    ['grep', { pattern: 'getHours|setHours' }, 'src/zeit.ts:41:    d.setHours(i)\nsrc/zeit.ts:44:      uhr: d.getHours()\nsrc/verlauf.ts:88:  const i = jetzt.getHours()\nsrc/verlauf.ts:112:    letzte.getHours()']
  ])
  werk({ content: 'Der Verlauf zählt immer 24 Stunden mit `setHours()`. Am 29. März gibt es 2 Uhr nicht, deshalb rutschen alle späteren Einträge um eine Stunde. Ich schreibe zuerst einen Test, der genau das zeigt.' }, [
    ['edit_file', { path: 'test/zeit.test.ts' }, 'bearbeitet: test/zeit.test.ts', { extra: { diffs: [diff('test/zeit.test.ts', 22, 0, ['  describe("Stundenverlauf", () => {', '+   it("zeigt am 29. März 23 Stunden", () => {', '+     const h = stunden("2026-03-29", "Europe/Berlin")', '+     expect(h).toHaveLength(23)', '+     expect(h[2].uhr).toBe("03:00")', '+   })'])] } }],
    ['run_command', { command: 'npm test' }, 'exit 1 (3.4s)\n✓ test/verlauf.test.ts  18 Tests\n✓ test/anzeige.test.ts  23 Tests\nFAIL  test/zeit.test.ts\n  zeigt am 29. März 23 Stunden\n  erwartet 23, bekommen 24\n\nTests  1 failed | 48 passed (49)', { ok: false, ms: 3400 }],
    ['edit_file', { path: 'src/zeit.ts' }, 'bearbeitet: src/zeit.ts', { extra: { diffs: [diff('src/zeit.ts', 14, 8, ['- for (let i = 0; i < 24; i++) {', '-   d.setHours(i)', '+ const ende = tagesEnde(tag, zone)', '+ for (let t = start; t < ende; t += STUNDE) {', '+   liste.push({ t, uhr: uhrzeit(t, zone) })'])] } }],
    ['edit_file', { path: 'src/verlauf.ts' }, 'bearbeitet: src/verlauf.ts', { extra: { diffs: [diff('src/verlauf.ts', 3, 5, ['- const i = jetzt.getHours()', '+ const i = liste.findIndex((h) => h.t > jetzt) - 1'])] } }],
    ['verify', {}, 'VERIFY GRÜN (npm test, 3.1s)\n✓ test/zeit.test.ts     8 Tests\n✓ test/verlauf.test.ts  18 Tests\n✓ test/anzeige.test.ts  23 Tests\n\nTests  49 passed (49)', { ms: 3100, extra: { command: 'npm test' } }],
    ['browser_check', { url: 'http://localhost:5173', screenshot: true }, 'Seite geladen: http://localhost:5173', { ms: 1900, extra: { images: [{ name: 'Start am Rechner', file: 'mock-1.png', w: 1280, h: 720 }, { name: 'Start am Handy', file: 'mock-2.png', w: 412, h: 892 }, { name: 'März am Handy', file: 'mock-3.png', w: 412, h: 892 }, { name: 'März am Rechner', file: 'mock-4.png', w: 1280, h: 720 }] } }]
  ])
  sag('assistant', '## Fertig\n\nBehoben. Der Verlauf zählt jetzt echte Stunden in deiner Zeitzone. Am 29. März sind das 23, am 25. Oktober 25. Der neue Test deckt den März ab, den Oktober noch nicht.')
  return {
    messages: m,
    runRecords: { 'd-r1': { status: 'success', endedAt: t, added: 39, removed: 13, applied: [{ id: 'g1', title: 'Antworten kurz und auf Deutsch' }, { id: 'g2', title: 'Erst ein Test, der den Fehler zeigt, dann die Korrektur' }, { id: 'g3', title: '`npm test` prüft dieses Projekt'.replace(/`/g, '') }], appliedTokens: 118, telemetry: { totalMs: 134_000, prefillMs: 9000, thinkingMs: 41_000, outputMs: 32_000, toolsMs: 48_900, verifyMs: 3100, rounds: 6, toolCalls: 11 } } }
  }
}

export function beispielGedaechtnis(jetzt: number, cwd: string): MemoryPoint[] {
  const p = (id: string, title: string, body: string, project: string | null, uses: number, tags: string[] = [], tage = 9): MemoryPoint => ({ id, title, body, tags, links: [], project, createdAt: jetzt - tage * 86_400_000, updatedAt: jetzt - tage * 86_400_000, uses, sessionId: 's1' })
  return [
    p('g1', 'Antworten kurz und auf Deutsch', '', null, 12), p('g2', 'Erst ein Test, der den Fehler zeigt, dann die Korrektur', 'Zuerst muss der Test rot sein. Erst danach wird der Code geändert.', null, 8),
    p('g4', 'Zeiten immer mit Zeitzone rechnen', 'Nie `setHours()` benutzen, sondern Zeitstempel und Zeitzone.', cwd, 0, ['fehler'], 0),
    // Welle 85: ein Arbeitsstand, den Forge nach einem Auftrag festgehalten hat
    { ...p('g5', 'Wetter-Verlauf: Stunden richtig zählen', '', cwd, 0, [], 1), art: 'stand', stand: { auto: true, dateien: ['src/verlauf.ts', 'src/verlauf.test.ts'], ergebnisse: [{ am: jetzt - 86_400_000, text: 'Der Verlauf zählt jetzt echte Stunden, auch am Tag der Umstellung.', n: 2 }], start: 'npm run dev', pruefung: { befehl: 'npm test', gruen: true }, offen: ['Test für den 25. Oktober'] } }
  ]
}

export function beispielHintergrund(jetzt: number, cwd: string): BgTaskInfo[] {
  const t = (id: string, title: string, x: Partial<BgTaskInfo>): BgTaskInfo => ({ id, kind: 'befehl', sessionId: 's1', cwd, prompt: title, title, status: 'running', startedAt: jetzt - 3 * M, step: '', sandboxed: false, ...x })
  return [
    t('b1', 'Bilder verkleinern', { prompt: 'node scripts/bilder.mjs', step: '34 von 120', moved: true }),
    t('b2', 'Alle Tests in drei Browsern', { prompt: 'npm run e2e', status: 'done', startedAt: jetzt - 20 * M, finishedAt: jetzt - 12 * M, exitCode: 0, result: ' Tests  214 passed (214)' }),
    t('b3', 'npm install', { status: 'done', startedAt: jetzt - 41 * M, finishedAt: jetzt - 40 * M, exitCode: 0 })
  ]
}
export const BG_AUSGABE: Record<string, string> = {
  b1: 'foto-032.jpg  4,1 MB → 312 KB\nfoto-033.jpg  3,8 MB → 290 KB\nfoto-034.jpg  5,0 MB → 401 KB\n', b2: 'chromium  214 bestanden\nfirefox   214 bestanden\nwebkit    214 bestanden\n', b3: 'added 312 packages in 14s\n'
}

/** Gezeichnete Beispielseite (Wetter) statt eines echten Screenshots. */
export function beispielBild(file: string): string {
  const hoch = /[23]/.test(file)
  const w = hoch ? 412 : 1280, h = hoch ? 892 : 720
  const n = 24
  const s = Array.from({ length: n }, (_, i) => { const x = Math.round(20 + 30 * Math.sin((i - 6) / 4) ** 2 + i); const b = (w - 80) / n; return `<rect x="${40 + i * b}" y="${h * 0.8 - x * (hoch ? 4 : 3)}" width="${b - 4}" height="${x * (hoch ? 4 : 3)}" rx="3" fill="${i === 2 ? '#e07a3f' : '#7faec8'}"/>` }).join('')
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#dcebf5"/><text x="40" y="${h * 0.22}" font-family="sans-serif" font-size="${hoch ? 74 : 92}" fill="#1f3440">12°</text><text x="42" y="${h * 0.3}" font-family="sans-serif" font-size="${hoch ? 18 : 24}" fill="#1f3440">Sonntag, 29. März, 23 Stunden</text>${s}</svg>`)}`
}

/** Erfundene Wetter-Seite, die auf Finger und Tastatur antwortet wie die echte am PC (src/core/handy-seite.ts) - nur fuer Browser und Bilder. */
export class BeispielSeite {
  private nr = 0
  private y = 0
  private max = 0
  private ort = ''
  private tag = 0
  private tat = 0
  private bild = -1
  private finger: { y: number; s: number; w: number; x: number } | null = null
  private stand: Pick<SeitenStand, 'feld' | 'frage' | 'hinweis'> = { feld: null, frage: null, hinweis: null }
  private weck: (() => void) | null = null
  constructor(private b: number, private h: number, private d: number, private dunkel: boolean) {}
  private neu(p: Partial<typeof this.stand> = {}): void { Object.assign(this.stand, p); this.nr++; this.weck?.() }
  tun(nr: number, taten: SeitenTat[]): void {
    taten.forEach((t, i) => {
      this.tat = nr + i
      if (t.a === 'ab') this.finger = { x: t.x, y: t.y, s: this.y, w: 0 }
      else if (t.a === 'zug' && this.finger) { const f = this.finger; f.w = Math.max(f.w, Math.abs(t.y - f.y)); if (f.w > 12) { this.y = Math.max(0, Math.min(this.max, f.s + f.y - t.y)); this.neu() } }
      else if (t.a === 'auf' && this.finger) {
        const f = this.finger, y = f.y + this.y
        this.finger = null
        if (f.w > 12) return
        if (y > 20 && y < 66) this.neu({ feld: { art: 'text', name: 'Ort suchen', wert: this.ort, nr: 1, oben: 20 - this.y, hoehe: 46, tastatur: 'search' } })
        else if (y > 330 && y < 330 + 7 * 58) { this.tag = Math.floor((y - 330) / 58); this.neu({ feld: null }) } else this.neu({ feld: null })
      } else if (t.a === 'text') { this.ort = t.wert; this.neu(this.stand.feld ? { feld: { ...this.stand.feld, wert: t.wert } } : {}) }
      else if (t.a === 'taste' || t.a === 'fertig') this.neu({ feld: null })
      else if (t.a === 'groesse') { this.b = t.breite; this.h = t.hoehe; this.neu() } else if (t.a === 'neu') { this.y = 0; this.neu() } else if (t.a === 'antwort') this.neu({ frage: null })
    })
  }
  async warte(nach: number): Promise<SeitenStand> {
    if (this.nr <= nach) await new Promise<void>((ok) => { const u = setTimeout(ok, 8_000); this.weck = () => { clearTimeout(u); ok() } })
    this.weck = null
    const mit = this.nr > nach || this.bild < 0
    if (mit) this.bild = this.nr
    return { nr: this.nr, y: this.y, yMax: this.max, grund: this.dunkel ? '#1b2830' : '#dcebf5', tat: this.tat, adresse: 'http://localhost:5173/', titel: 'Wetter', laedt: false, zurueck: false, ...this.stand, ...(mit ? { bild: this.male() } : {}) }
  }
  private male(): string {
    const { b, h, d } = this
    const c = document.createElement('canvas')
    c.width = Math.round(b * d); c.height = Math.round(h * d)
    const g = c.getContext('2d')!
    const F = this.dunkel ? { bg: '#1b2830', tx: '#e8f1f6', le: '#8fa9b8', ka: '#253742' } : { bg: '#dcebf5', tx: '#1f3440', le: '#55707f', ka: '#eef6fb' }
    g.scale(d, d); g.fillStyle = F.bg; g.fillRect(0, 0, b, h); g.translate(0, -this.y)
    const kasten = (x: number, y: number, w: number, k: number, f: string): void => { g.fillStyle = f; g.beginPath(); g.roundRect(x, y, w, k, 14); g.fill() }
    const text = (t: string, x: number, y: number, n: number, f: string, dick = 400): void => { g.fillStyle = f; g.font = `${dick} ${n}px "IBM Plex Sans", sans-serif`; g.fillText(t, x, y) }
    kasten(20, 20, b - 40, 46, F.ka); text(this.ort || 'Ort suchen', 38, 49, 16, this.ort ? F.tx : F.le)
    text(this.ort || 'Hamburg', 20, 108, 19, F.tx, 500); text('12°', 18, 182, 72, F.tx, 500); text('Sonntag, 29. März, 23 Stunden', 20, 212, 16, F.le)
    for (let i = 0; i < 23; i++) { const k = 18 + 34 * Math.sin((i - 5) / 4.2) ** 2 + i * 0.8; g.fillStyle = i === 2 ? '#e07a3f' : '#7faec8'; const w = (b - 40) / 23; g.beginPath(); g.roundRect(20 + i * w, 306 - k, w - 3, k, 3); g.fill() }
    ;['Heute', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag', 'Montag', 'Dienstag', 'Mittwoch'].forEach((t, i) => { const y = 330 + i * 58; kasten(20, y, b - 40, 50, i === this.tag ? '#7faec8' : F.ka); text(t, 36, y + 31, 16.5, i === this.tag ? '#12222b' : F.tx, 500); text(`${8 + ((i * 5) % 7)}°  ${2 + ((i * 3) % 5)}°`, b - 100, y + 31, 16, i === this.tag ? '#12222b' : F.le) })
    this.max = Math.max(0, 330 + 11 * 58 + 12 - h)
    return c.toDataURL('image/jpeg', 0.9)
  }
}
