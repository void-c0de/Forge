// Welle 53/74: Liste dessen, was im Hintergrund laeuft oder gelaufen ist - ueber alle Chats: Auftraege, Entwicklungsserver, verschobene
// Befehle. Sie sagt nur, was ist; wann ein Auftrag rechnen darf, regelt hintergrund-spur.ts, ausgefuehrt wird er in runs.ts wie jeder andere.
// Die Liste liegt klein in einer Datei (nur bei Beginn, Ende und Ausblenden geschrieben, nie je Schritt). Nach einem Neustart steht ehrlich da,
// was das Schliessen von Forge unterbrochen hat. Bewusst ohne Electron (testbar).
import { existsSync, readFileSync } from 'node:fs'
import type { BackgroundInfo, BgTaskInfo, RunEvent, ToolCall } from '../core/types'
import { writeFileAtomicSync } from '../core/fs-atomic'
import { ergebnisZeile } from '../core/output-kurz'
import { ohneVermerk } from '../core/prompts/harness-display'

const MAX_TASKS = 30
/** So oft hoechstens geht die Liste hinaus, wenn nur der Schritt wechselt (ms). */
const MELDE_MS = 500
const lebt = (t: BgTaskInfo): boolean => t.status === 'running' || t.status === 'queued' || t.status === 'paused'

const kurz = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

/** Name eines Befehls in Worten, soweit er eindeutig ist; sonst der Befehl selbst. */
export function befehlName(command: string): string {
  const c = command.trim()
  if (/^(npm|pnpm|yarn|bun)\s+(i|install|ci|add)\b|^pip3?\s+install\b|^cargo\s+fetch\b/i.test(c)) return 'Abhängigkeiten installieren'
  if (/^((npm|pnpm|yarn|bun)\s+(run\s+)?test|npx\s+(vitest|jest)|pytest|cargo\s+test|go\s+test|dotnet\s+test)\b/i.test(c)) return 'Tests'
  if (/^((npm|pnpm|yarn|bun)\s+run\s+build|cargo\s+build|make|gradlew?|\.\/gradlew|dotnet\s+build)\b/i.test(c)) return 'Bauen'
  return kurz(c, 64)
}

const VERB: Record<string, string> = {
  read_file: 'Liest', outline: 'Liest', list_dir: 'Sieht nach', glob: 'Sucht', grep: 'Sucht', find_symbol: 'Sucht', search_docs: 'Sucht', write_file: 'Schreibt', edit_file: 'Ändert',
  multi_edit: 'Ändert', run_command: 'Führt aus', run_background: 'Startet', verify: 'Prüft', web_search: 'Sucht im Web', web_fetch: 'Liest Webseite', remember: 'Merkt sich', browser_check: 'Sieht sich die Seite an'
}
function schritt(call: Pick<ToolCall, 'name' | 'arguments'>): string {
  const a = call.arguments ?? {}
  const ziel = [a.path, a.command, a.query, a.pattern].find((x) => typeof x === 'string' && x.trim()) as string | undefined
  return kurz(`${VERB[call.name] ?? 'Arbeitet'}${ziel ? ` ${ziel}` : ''}`, 110)
}

const UNTERBROCHEN: Partial<BgTaskInfo> = { status: 'aborted', interrupted: true, waiting: undefined, step: 'Unterbrochen, weil Forge beendet wurde' }

export interface BgListeDeps {
  broadcast: (tasks: BgTaskInfo[]) => void
  /** Datei fuer die Liste (fehlt = nur im Speicher). */
  datei?: () => string
  now?: () => number
  /** Gibt es den Chat noch? (Eintraege geloeschter Chats fallen beim Laden weg) */
  gibtEs?: (sessionId: string) => boolean
  /** Chat geloescht, aber noch zurueckzuholen */
  imPapierkorb?: (sessionId: string) => boolean
}

export class BgTaskManager {
  private tasks = new Map<string, BgTaskInfo>()
  private geladen = false
  private letzte = 0
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly deps: BgListeDeps) {}

  /** Forge wird beendet: was noch laeuft, gilt als unterbrochen; danach aendert sich die Liste nicht mehr. */
  beenden(): void {
    this.lade()
    for (const t of this.tasks.values()) if (lebt(t)) Object.assign(t, UNTERBROCHEN, { finishedAt: this.now() })
    this.speichern()
    this.zu = true
  }
  private zu = false

  private now(): number { return this.deps.now?.() ?? Date.now() }

  private lade(): void {
    if (this.geladen) return
    this.geladen = true
    const p = this.deps.datei?.()
    if (!p || !existsSync(p)) return
    try {
      const j = JSON.parse(readFileSync(p, 'utf8')) as { tasks?: BgTaskInfo[] }
      let unterbrochen = false
      for (const t of Array.isArray(j.tasks) ? j.tasks : []) {
        if (!t || typeof t.id !== 'string' || typeof t.title !== 'string' || typeof t.startedAt !== 'number') continue
        if (this.deps.imPapierkorb?.(t.sessionId)) this.versteckt.add(t.sessionId) // Welle 83: kommt der Chat zurueck, stehen sie wieder da
        else if (this.deps.gibtEs && !this.deps.gibtEs(t.sessionId)) { unterbrochen = true; continue }
        if (lebt(t)) {
          unterbrochen = true
          Object.assign(t, UNTERBROCHEN)
        }
        this.tasks.set(t.id, t)
      }
      if (unterbrochen) this.speichern()
    } catch { /* kaputte Datei: leere Liste */ }
  }

  private speichern(): void {
    if (this.zu) return
    const p = this.deps.datei?.()
    if (!p) return
    try { writeFileAtomicSync(p, JSON.stringify({ version: 1, tasks: [...this.tasks.values()].map((t) => ({ ...t, prompt: t.prompt.slice(0, 1000) })) })) } catch { /* Liste ist nur Anzeige */ }
  }

  private melde(sofort = true): void {
    if (this.zu) return
    const rest = this.letzte + MELDE_MS - this.now()
    if (!sofort && rest > 0) {
      this.timer ??= setTimeout(() => { this.timer = null; this.melde() }, rest)
      return
    }
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.letzte = this.now()
    this.deps.broadcast(this.list())
  }

  list(sessionId?: string): BgTaskInfo[] {
    this.lade()
    const all = [...this.tasks.values()].filter((t) => !this.versteckt.has(t.sessionId)).sort((a, b) => b.startedAt - a.startedAt)
    return (sessionId ? all.filter((t) => t.sessionId === sessionId) : all).map((t) => ({ ...t }))
  }

  private versteckt = new Set<string>()
  /** Chat im Papierkorb (ausgeblendet), zurueckgeholt oder endgueltig geloescht (auch aus der Datei). */
  chat(sessionId: string, was: 'papierkorb' | 'zurueck' | 'weg'): void {
    this.lade()
    const seine = [...this.tasks.values()].filter((t) => t.sessionId === sessionId)
    if (was === 'papierkorb') this.versteckt.add(sessionId)
    else this.versteckt.delete(sessionId)
    if (was === 'weg') for (const t of seine) this.tasks.delete(t.id)
    if (!seine.length) return
    if (was === 'weg') this.speichern()
    this.melde()
  }

  get(id: string): BgTaskInfo | undefined { this.lade(); return this.tasks.get(id) }

  anlegen(t: Omit<BgTaskInfo, 'status' | 'step' | 'sandboxed' | 'title'> & Partial<BgTaskInfo>): BgTaskInfo {
    this.lade()
    const info: BgTaskInfo = { status: 'running', step: 'Startet', sandboxed: false, ...t, title: kurz(t.title ?? t.prompt, 64) || 'Auftrag' }
    this.tasks.set(info.id, info)
    const fertig = [...this.tasks.values()].filter((x) => !lebt(x)).sort((a, b) => (a.finishedAt ?? a.startedAt) - (b.finishedAt ?? b.startedAt))
    while (this.tasks.size > MAX_TASKS && fertig.length) this.tasks.delete(fertig.shift()!.id)
    this.speichern()
    this.melde()
    return { ...info }
  }

  /** wichtig = sofort melden; sonst gebuendelt (Schritt wechselt). */
  aendern(id: string, patch: Partial<BgTaskInfo>, wichtig = true): void {
    const t = this.tasks.get(id)
    if (!t || (Object.keys(patch) as (keyof BgTaskInfo)[]).every((k) => t[k] === patch[k])) return
    Object.assign(t, patch)
    this.melde(wichtig)
  }

  entfernen(id: string): boolean {
    this.lade()
    if (!this.tasks.delete(id)) return false
    this.speichern()
    this.melde()
    return true
  }

  /** Aus der Liste nehmen (nur Fertiges). Der Chat des Auftrags bleibt. */
  dismiss(id: string): boolean {
    const t = this.get(id)
    return !!t && !lebt(t) && this.entfernen(id)
  }

  /** Ereignis eines Auftrags im Hintergrund: welcher Schritt laeuft, wartet er auf den Benutzer? */
  ereignis(id: string, e: RunEvent): void {
    if (e.type === 'tool_call') this.aendern(id, { status: 'running', step: schritt(e.call), waiting: undefined }, false)
    else if (e.type === 'permission_request') this.aendern(id, { waiting: 'erlaubnis', step: `Wartet auf deine Erlaubnis: ${schritt(e.call)}` })
    else if (e.type === 'ask_user') this.aendern(id, { waiting: 'frage', step: `Wartet auf deine Antwort: ${kurz(e.questions[0]?.question ?? '', 120)}` })
    else if (e.type === 'tool_result' && this.tasks.get(id)?.waiting) this.aendern(id, { waiting: undefined })
    else if (e.type === 'message' && e.message.role === 'assistant' && ohneVermerk(e.message.content).trim()) { const t = this.tasks.get(id); if (t) t.result = ohneVermerk(e.message.content).trim().slice(0, 2000) }
    else if (e.type === 'done') { const t = this.tasks.get(id); if (t) { t.verifyGreen = e.verifyGreen; if (e.finalMessage?.trim()) t.result = e.finalMessage.trim().slice(0, 2000) } }
  }

  /** Frage bzw. Erlaubnis beantwortet (egal auf welchem Geraet). */
  beantwortet(id: string): void {
    if (this.tasks.get(id)?.waiting) this.aendern(id, { waiting: undefined, step: 'Arbeitet weiter' })
  }

  fertig(id: string, patch: Partial<BgTaskInfo> & Pick<BgTaskInfo, 'status' | 'step'>): void {
    const t = this.tasks.get(id)
    if (!t || !lebt(t)) return
    Object.assign(t, { waiting: undefined, finishedAt: this.now() }, patch)
    this.speichern()
    this.melde()
  }

  /** Prozess eines Chats: Entwicklungsserver, verschobener oder vom Modell im Hintergrund gestarteter Befehl. ausgabe = Ende der Ausgabe. */
  prozess(sessionId: string, cwd: string, p: BackgroundInfo, was: 'start' | 'url' | 'ende', ausgabe = ''): void {
    const id = `${sessionId}:${p.id}:${p.startedAt}`
    if (was === 'start') this.anlegen({ id, kind: 'befehl', sessionId, cwd, prompt: p.command, title: befehlName(p.command), startedAt: p.startedAt, step: 'Läuft' })
    else if (was === 'url' && this.tasks.has(id)) { Object.assign(this.tasks.get(id)!, { kind: 'server', title: 'Entwicklungsserver', url: p.url }); this.speichern(); this.melde() }
    else if (was === 'ende') {
      const vonHand = this.vonHand.delete(id)
      const gestoppt = vonHand || p.killed === true
      // was nur fuer den Auftrag da war und mit ihm endete, ist keine Nachricht wert
      if (gestoppt && !p.moved && !p.url && !vonHand) { this.entfernen(id); return }
      this.fertig(id, {
        status: gestoppt ? 'aborted' : p.exitCode === 0 ? 'done' : 'error', exitCode: p.exitCode,
        step: gestoppt ? 'Gestoppt' : ergebnisZeile(ausgabe) || (p.exitCode === 0 ? 'Ohne Fehler' : `Fehler ${p.exitCode ?? ''}`.trim()),
        ...(ausgabe.trim() ? { result: ausgabe.trim().slice(-2000) } : {})
      })
    }
  }
  private vonHand = new Set<string>()
  /** Der Benutzer stoppt diesen Prozess: sein Ende steht als „Gestoppt“ da, auch wenn er noch einen Fehlercode liefert. */
  stoppen(id: string): void { this.vonHand.add(id) }
}
