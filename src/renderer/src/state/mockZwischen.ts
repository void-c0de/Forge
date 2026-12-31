// Welle 84 „Zwischendurch antworten“ zum Durchspielen ohne Modell: PC (mockApi.ts) und App (mobile/src/lib/mock.ts) fuehren denselben erfundenen
// Auftrag. Er beginnt mit „Baue die Exportseite um“, dauert rund eine halbe Minute und haelt sich an die Regeln aus SPEC.md 3.18a: beim
// Nachdenken und im Zwischentext unterbricht er sich, Werkzeug, Befehl und Schlussantwort laufen zu Ende. Schreiben laesst sich dabei alles;
// „grün“, „Datum“ … werden zu einem Wunsch (mit „PDF“ geht er schief, mit „vielleicht“ sagt am Ende niemand etwas dazu), „Stopp“ beendet ihn.
import { HARNESS_INTERRUPTED_NOTE, HARNESS_STEER_NOTE, HARNESS_ZWISCHEN_NOTE, HARNESS_ZWISCHEN_WEITER, type ChatImage, type ChatMessage, type RunChanges, type RunEvent, type StepDiff, type ToolCall } from '../../../core/types'
import type { NachrichtZitate } from '../../../core/zitat'
import { ZWISCHEN_SAMMELN_MS, type Wartend, type Wunsch } from '../../../core/zwischen'

export const ZWISCHEN_AUFTRAG = /exportseite/i
interface Item { id: string; text: string; at: number; zitate?: NachrichtZitate; attachments?: string[]; images?: ChatImage[] }
/** Was nach dem Ende noch wartete: Damit beginnt gleich der naechste Auftrag. */
export interface Ausgang { status: 'success' | 'aborted'; text: string; rest: Item[] }

const zeilen = (t: string, k: '+' | '-' | ' ', ab = 1): StepDiff['lines'] => t.split('\n').map((x, i) => ({ k, t: x, n: ab + i }))
const TABELLE = `export function Tabelle({ zeilen }: { zeilen: Zeile[] }) {\n  return (\n    <table className="vorschau">\n      <tbody>{zeilen.map((z) => <tr key={z.id}><td>{z.name}</td><td>{z.betrag}</td></tr>)}</tbody>\n    </table>\n  )\n}`
const CSV = `import type { Zeile } from './daten'\n\n/** Eine Zeile je Eintrag, Felder mit Semikolon getrennt (so öffnet Excel sie richtig). */\nexport function alsCsv(zeilen: Zeile[]): string {\n  const kopf = 'Name;Betrag;Datum'\n  const rest = zeilen.map((z) => [z.name, z.betrag, z.datum].map(maskiert).join(';'))\n  return [kopf, ...rest].join('\\r\\n')\n}\n\nfunction maskiert(wert: string | number): string {\n  const t = String(wert)\n  return /[;"\\n]/.test(t) ? '"' + t.replaceAll('"', '""') + '"' : t\n}\n`

/** Steckt Arbeit in der Nachricht? Dann der Wunsch in hoechstens sechs Woertern. */
function wunschIn(text: string): string {
  if (/grün/i.test(text)) return 'grüner Knopf'
  if (/datum/i.test(text)) return 'Datum im Dateinamen'
  if (/pdf/i.test(text)) return 'Export als PDF'
  if (!/\b(?:mach|bau|füg|schreib|änder|nimm|setz|ergänz|lösch|zeig|pack|sortier)\w*/i.test(text)) return ''
  return text.replace(/[.?!,„“"]+/g, ' ').replace(/\b(?:kannst|könntest|du|bitte|noch|auch|mal|und|mach\w*|bau\w*|schreib\w*|füge?|nimm|setze?)\b/gi, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ')
}

export class ZwischenMock {
  private readonly warten = new Map<string, Item[]>()
  private readonly sofort = new Set<string>()
  private readonly dateien = new Map<string, Map<string, { kind: 'created' | 'modified'; added: number; removed: number }>>()
  private nr = 0
  constructor(private readonly o: {
    emit: (e: RunEvent) => void
    /** Nachricht in den Verlauf des Chats und als Ereignis hinaus. */
    sag: (runId: string, m: ChatMessage) => void
    weg: (runId: string) => boolean
    /** Einstellung „Zwischendurch antworten“ */
    an: () => boolean
    /** 1 = wie echt; kleiner = schneller (Tests) */
    tempo?: number
    /** Etappen melden (Zeile ueber dem Eingabefeld am Handy) */
    etappen?: boolean
  }) {}

  /** Was dieser Auftrag geändert hat (Endzeile, Reiter „Änderungen“); null = nicht von hier. */
  aenderungen(runId: string, cwd: string): RunChanges | null {
    const d = this.dateien.get(runId)
    return d ? { runId, sessionId: '', cwd, canUndo: true, undone: false, changes: [...d].map(([path, x]) => ({ path, backedUp: true, ...x })) } : null
  }
  summe(runId: string): { added: number; removed: number } { const l = [...this.dateien.get(runId)?.values() ?? []]; return { added: l.reduce((n, x) => n + x.added, 0), removed: l.reduce((n, x) => n + x.removed, 0) } }
  hat(runId: string): boolean { return this.warten.has(runId) }
  stand(): Record<string, Wartend[]> { return Object.fromEntries([...this.warten].filter(([, l]) => l.length).map(([r, l]) => [r, l.map((n) => this.note(n))])) }
  private note(n: Item): Wartend { return { id: n.id, text: n.text, ...(n.zitate ? { zitate: n.zitate } : {}), ...(this.o.an() ? { zwischen: true, at: n.at, ...(n.attachments ? { attachments: n.attachments } : {}), ...(n.images ? { images: n.images } : {}) } : {}) } }
  private melde(runId: string, n: Item, state: 'pending' | 'injected' | 'cancelled' | 'dropped' | 'deferred'): void {
    this.o.emit({ type: 'steer', runId, state, ...(state === 'pending' ? this.note(n) : { id: n.id, text: n.text, ...(this.o.an() ? { zwischen: true as const } : {}) }) })
  }
  steer(runId: string, x: Omit<Item, 'id' | 'at'> & { now?: boolean }): { ok: boolean; id?: string; error?: string } {
    const l = this.warten.get(runId)
    if (!l) return { ok: false, error: 'Der Auftrag läuft nicht mehr.' }
    const { now, ...rest } = x
    const n: Item = { ...rest, id: `n${++this.nr}-${runId.slice(0, 6)}`, at: Date.now() }
    l.push(n)
    if (now) this.sofort.add(runId)
    this.melde(runId, n, 'pending')
    return { ok: true, id: n.id }
  }
  jetzt(runId: string, id: string): { ok: boolean; error?: string } { return this.finde(runId, id) ? (this.sofort.add(runId), { ok: true }) : { ok: false, error: 'Die Nachricht wartet nicht mehr.' } }
  zurueck(runId: string, id: string): { ok: boolean; error?: string } {
    const n = this.finde(runId, id)
    if (!n) return { ok: false, error: 'Die Nachricht ist schon beim Modell angekommen.' }
    this.warten.set(runId, this.warten.get(runId)!.filter((x) => x !== n))
    this.melde(runId, n, 'cancelled')
    return { ok: true }
  }
  aendern(runId: string, id: string, text: string): { ok: boolean; error?: string } {
    const n = this.finde(runId, id)
    if (!n) return { ok: false, error: 'Die Nachricht ist schon beim Modell angekommen.' }
    n.text = text.trim()
    this.melde(runId, n, 'pending')
    return { ok: true }
  }
  private finde(runId: string, id: string): Item | undefined { return this.warten.get(runId)?.find((x) => x.id === id) }

  async lauf(runId: string): Promise<Ausgang> {
    this.warten.set(runId, [])
    this.dateien.set(runId, new Map())
    const { emit, sag } = this.o
    const tempo = this.o.tempo ?? 1
    const weg = (): boolean => this.o.weg(runId)
    const schlaf = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms * tempo))
    const liste = (): Item[] => this.warten.get(runId)!
    const wuensche: Wunsch[] = []
    let ende = false, aufruf = 0, bisher = 'Ich sehe mir gerade an, wie die Seite aufgebaut ist.'
    /** Darf sich das Modell hier unterbrechen? Es wartet kurz, ob noch eine Nachricht kommt. */
    const ruft = (): boolean => liste().length > 0 && (this.sofort.has(runId) || (this.o.an() && Date.now() - liste().at(-1)!.at >= ZWISCHEN_SAMMELN_MS * tempo))
    /** Text einlaufen lassen. false = fuer eine Nachricht unterbrochen (das Angefangene steht dann schon im Verlauf). */
    const strom = async (text: string, channel: 'content' | 'reasoning', fest = false): Promise<boolean> => {
      let da = ''
      for (const w of text.split(/(?<= )/)) {
        if (weg()) return true
        if (!fest && da && ruft()) {
          sag(runId, { role: 'assistant', content: `${channel === 'content' ? da : ''}${HARNESS_INTERRUPTED_NOTE}`, createdAt: Date.now(), ...(channel === 'reasoning' ? { reasoning: da } : {}), ...(this.o.an() ? { zwischen: { runId, auf: [], still: true } } : {}) })
          return false
        }
        emit({ type: 'token', runId, text: w, channel })
        da += w
        await schlaf(55)
      }
      return true
    }
    /** Alles Wartende einspeisen und zusammen beantworten. */
    const einspeisen = async (): Promise<void> => {
      while (liste().length && !weg() && !ende) {
        const items = this.warten.get(runId)!
        this.warten.set(runId, [])
        this.sofort.delete(runId)
        const an = this.o.an()
        for (const n of items) {
          const files = (n.attachments ?? []).map((a) => `\n\n[Anhang: ${a}]\n\`\`\`\nErfundener Inhalt von ${a}\n\`\`\``).join('')
          sag(runId, { role: 'user', content: `${n.text}\n\n${an ? HARNESS_ZWISCHEN_NOTE : HARNESS_STEER_NOTE}${files}`, createdAt: Date.now(), ...(an ? { steerId: n.id } : {}), ...(n.attachments ? { attachments: n.attachments } : {}), ...(n.images ? { images: n.images } : {}), ...(n.zitate ? { zitate: n.zitate } : {}) })
          this.melde(runId, n, 'injected')
        }
        await schlaf(900)
        if (!an) return
        ende = items.some((n) => /^\s*stopp?[.!]*\s*$/i.test(n.text)) // der erfundene Auftrag spielt hier das Modell: im echten Lauf versteht es die Nachricht selbst
        const neu = ende ? [] : items.map((n) => wunschIn(n.text)).filter(Boolean).map((text, i): Wunsch => ({ id: `${runId}-w${wuensche.length + i + 1}`, text, stand: 'offen' }))
        const ja = neu.length ? (neu[0]!.text === 'grüner Knopf' ? 'Ja, den Knopf mache ich gleich grün. ' : 'Ja, das kommt gleich dazu. ') : ''
        const text = ende ? 'In Ordnung, ich höre auf. Was bis hierher geändert ist, bleibt so stehen.' : `${ja}${bisher}`
        await strom(text, 'content', true)
        if (weg()) return
        wuensche.push(...neu)
        sag(runId, { role: 'assistant', content: text, createdAt: Date.now(), zwischen: { runId, auf: items.map((n) => n.id), ...(neu.length ? { wuensche: neu.map((w) => ({ ...w })) } : {}) } })
        if (!ende) sag(runId, { role: 'user', content: HARNESS_ZWISCHEN_WEITER, createdAt: Date.now() })
      }
    }
    const denke = async (text: string): Promise<string> => { for (;;) { if (weg() || ende) return ''; if (await strom(text, 'reasoning')) return text; await einspeisen(); await schlaf(500) } }
    const sprich = async (text: string): Promise<string> => { if (weg() || ende) return ''; if (await strom(text, 'content')) return text; await einspeisen(); await schlaf(500); return '' }
    const werkzeug = async (name: string, args: Record<string, unknown>, ms: number, aus: string, x: { gedanke?: string; text?: string; diff?: StepDiff; command?: string; live?: string[]; schreibt?: boolean } = {}): Promise<void> => {
      if (weg() || ende) return
      const call: ToolCall = { id: `${runId}-c${++aufruf}`, name, arguments: args }
      const pfad = String(args['path'] ?? args['command'] ?? '')
      emit({ type: 'tool_pending', runId, index: 0, name, ...(pfad ? { path: pfad } : {}) })
      if (x.schreibt) for (const t of JSON.stringify(args).match(/[\s\S]{1,9}/g) ?? []) { if (weg()) return; emit({ type: 'tool_text', runId, index: 0, name, text: t }); await schlaf(30) }
      else await schlaf(250)
      if (weg()) return
      sag(runId, { role: 'assistant', content: x.text ?? '', createdAt: Date.now(), toolCalls: [call], ...(x.gedanke ? { reasoning: x.gedanke, ms: 5200 } : {}) })
      emit({ type: 'tool_call', runId, call })
      for (const l of x.live ?? ['']) { await schlaf(ms / (x.live?.length ?? 1)); if (weg()) return; if (l) emit({ type: 'tool_output', runId, callId: call.id, text: `${l}\n` }) }
      if (x.diff) { const l = this.dateien.get(runId)!, v = l.get(x.diff.path); l.set(x.diff.path, { kind: v?.kind ?? x.diff.kind, added: (v?.added ?? 0) + x.diff.added, removed: (v?.removed ?? 0) + x.diff.removed }) }
      const extra = { ...(x.diff ? { diffs: [x.diff] } : {}), ...(x.command ? { command: x.command } : {}) }
      emit({ type: 'tool_result', runId, callId: call.id, name, ok: true, output: aus, durationMs: ms, extra })
      sag(runId, { role: 'tool', content: aus, toolCallId: call.id, toolName: name, ok: true, ms, createdAt: Date.now(), extra })
      await einspeisen()
      if (!weg()) await schlaf(500)
    }
    const lies = (path: string, n: number, gedanke?: string): Promise<void> => werkzeug('read_file', { path }, 300, `${path} (Zeilen 1-${n} von ${n})\nhash(1-${n})=1a2b3c4d\n${Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(3, '0')}|// Zeile ${i + 1}`).join('\n')}`, { gedanke })
    const aendere = (path: string, a: string, b: string, plus: number, minus: number, x: { gedanke?: string; text?: string } = {}): Promise<void> => werkzeug('edit_file', { path, new_content: b }, 400, `bearbeitet: ${path}`, { ...x, diff: { path, kind: 'modified', added: plus, removed: minus, lines: [...zeilen(a, '-'), ...zeilen(b, '+')] } })

    const etappe = (i: number): void => { if (this.o.etappen && !weg()) emit({ type: 'tasks', runId, tasks: ['Tabelle bauen', 'Export schreiben', 'Tests laufen lassen'].map((title, n) => ({ id: `t${n}`, title, files: [], status: n < i ? 'done' : n === i ? 'running' : 'open' })) }) }

    await schlaf(500)
    etappe(0)
    await lies('src/export/seite.tsx', 142, await denke('Erst ansehen, wie die Exportseite heute aufgebaut ist. Dann die Tabelle mit der Vorschau, danach den Export als CSV-Datei. Zum Schluss laufen die Tests. Wichtig ist das Semikolon als Trenner, sonst landet in Excel alles in einer Spalte. Beträge brauchen ein Komma, Felder mit Anführungszeichen müssen maskiert werden.'))
    await lies('src/export/daten.ts', 88)
    bisher = 'Als Erstes kommt die Tabelle, danach der Export.'
    await werkzeug('write_file', { path: 'src/export/tabelle.tsx', content: TABELLE }, 300, 'geschrieben: src/export/tabelle.tsx (96 Zeilen)', { schreibt: true, diff: { path: 'src/export/tabelle.tsx', kind: 'created', added: 96, removed: 0, lines: zeilen(TABELLE, '+') } })
    await aendere('src/export/seite.tsx', '<p>Export folgt</p>', '<Tabelle zeilen={zeilen} />', 24, 41, { gedanke: await denke('Die Seite bekommt jetzt die Tabelle statt des alten Absatzes. Der Knopf bleibt vorerst, wo er ist, und zeigt später auf den neuen Export. Die Vorschau zeigt höchstens zehn Zeilen, darunter steht, wie viele es insgesamt sind. Lange Namen kürzt die Tabelle, der Export nie.') })
    etappe(1)
    bisher = 'Die Tabelle steht schon, gerade schreibe ich den Export. Danach laufen noch die Tests.'
    await werkzeug('run_command', { command: 'npm run build' }, 8000, 'exit 0 in 8000ms\nAlles gebaut.', { text: await sprich('Die Tabelle ist fertig. Bevor ich den Export schreibe, baue ich einmal alles, damit ein Tippfehler gleich auffällt und nicht erst am Ende, wenn noch viel mehr dazugekommen ist.'), live: ['> build', '> vite build', 'transforming ...', '214 modules transformed.', 'rendering chunks ...', 'dist/index.html   0.9 kB', 'dist/app.js     182.4 kB', 'Alles gebaut.'] })
    await werkzeug('write_file', { path: 'src/export/csv.ts', content: CSV }, 300, 'geschrieben: src/export/csv.ts (58 Zeilen)', { schreibt: true, diff: { path: 'src/export/csv.ts', kind: 'created', added: 58, removed: 0, lines: zeilen(CSV, '+') } })
    etappe(2)
    bisher = 'Tabelle und Export stehen, es fehlen nur noch die Tests.'
    await denke('Der Export ist da und maskiert Felder mit Semikolon oder Anführungszeichen. Jetzt hängt der Knopf noch am alten Stand. Danach laufen die Tests, die Vorschau hat schon einen eigenen.')
    for (let i = 0; i < wuensche.length; i++) { // die Liste kann dabei noch wachsen
      const w = wuensche[i]!
      const nein = /pdf/i.test(w.text)
      if (!nein) await aendere('src/export/seite.css', 'background: var(--grau);', 'background: var(--gruen);', 3, 1)
      if (weg() || ende || /vielleicht/i.test(w.text)) continue
      w.stand = nein ? 'nicht' : 'erledigt'
      emit({ type: 'wunsch', runId, id: w.id, text: w.text, stand: w.stand })
    }
    await werkzeug('verify', {}, 3100, 'VERIFY GRÜN\nexit 0 in 3100ms\n\n      Tests  31 passed (31)', { command: 'npm test' })
    let text = ''
    if (!weg() && !ende) {
      text = `## Fertig\nDie Exportseite zeigt jetzt eine Tabelle mit Vorschau, darunter liegt der Export als CSV-Datei.${wuensche.some((w) => w.text === 'grüner Knopf') ? ' Der Knopf „Exportieren“ ist grün.' : ''}${wuensche.some((w) => w.stand === 'nicht') ? ' Als PDF geht es noch nicht, dafür fehlt eine Bibliothek.' : ''}`
      await strom(text, 'content', true)
      if (!weg()) { sag(runId, { role: 'assistant', content: text, createdAt: Date.now() }); await einspeisen() }
    }
    await schlaf(700)
    for (const w of wuensche) if (w.stand === 'offen') { w.stand = 'dazu'; emit({ type: 'wunsch', runId, id: w.id, text: w.text, stand: 'dazu' }) }
    const rest = this.warten.get(runId)!
    this.warten.delete(runId)
    return { status: weg() ? 'aborted' : 'success', text, rest }
  }
  /** Nach dem Ereignis done: Was noch wartete, geht verloren (gestoppt) oder in den naechsten Auftrag. */
  nachEnde(runId: string, a: Ausgang): void { for (const n of a.rest) this.melde(runId, n, a.status === 'aborted' ? 'dropped' : 'deferred') }
}
