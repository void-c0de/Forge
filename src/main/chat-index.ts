// Welle 74: Merkzettel fuer die Chat-Liste (<Datenordner>/chat-liste.json). Die Liste braucht je Chat nur Titel, Ort, Zeiten und Zahlen -
// frueher wurde dafuer bei JEDEM Aktualisieren jeder Chat ganz gelesen und zerlegt. Jetzt gilt der gemerkte Eintrag, solange Groesse und
// Aenderungszeit der Dateien stimmen; sonst wird nur dieser eine Chat neu gelesen. Der Merkzettel ist jederzeit entbehrlich: fehlt er, ist er
// kaputt oder aus einer anderen Fassung, entsteht er neu. Er gehoert zu diesem System (nicht in Datensicherung und gemeinsamen Ordner).
// Kein Electron.
import { readFileSync } from 'node:fs'
import type { SessionSummary } from '../core/types'
import { writeFileAtomic, writeFileAtomicSync } from '../core/fs-atomic'

export interface IndexEintrag {
  /** Groesse und Aenderungszeit der .json, Groesse der Zeilen-Datei. */
  g: number
  t: number
  z: number
  /** Listeneintrag; cwd so, wie er in der Datei steht (Pfad-Zuordnung passiert beim Anzeigen). */
  e: SessionSummary
  /** Bilddateien, auf die der Chat verweist (Aufraeumen von attachments/ ohne alle Chats zu lesen). */
  b?: string[]
}

/** So lange nach der letzten Aenderung wird der Merkzettel gesichert. */
const SICHERN_MS = 5000

export class ChatIndex {
  private m = new Map<string, IndexEintrag>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private neu = false

  constructor(readonly pfad: string, private fassung: string) {
    try {
      const j = JSON.parse(readFileSync(pfad, 'utf8')) as { v?: string; chats?: Record<string, IndexEintrag> }
      if (j.v === fassung && j.chats) for (const [k, e] of Object.entries(j.chats)) if (e?.e && typeof e.e.id === 'string') this.m.set(k, e)
    } catch { /* fehlt oder kaputt: neu aufbauen */ }
  }

  /** Gemerkter Eintrag, wenn er noch zu den Dateien passt. */
  hole(name: string, g: number, t: number, z: number): IndexEintrag | null {
    const e = this.m.get(name)
    return e && e.g === g && e.t === t && e.z === z ? e : null
  }

  setze(name: string, e: IndexEintrag): void {
    this.m.set(name, e)
    this.spaeter()
  }

  /** Nur diese Chats gibt es noch. */
  behalte(names: ReadonlySet<string>): void {
    for (const k of [...this.m.keys()]) if (!names.has(k)) { this.m.delete(k); this.spaeter() }
  }

  private text(): string {
    return JSON.stringify({ v: this.fassung, chats: Object.fromEntries(this.m) })
  }

  private spaeter(): void {
    this.neu = true
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.neu = false
      void writeFileAtomic(this.pfad, this.text()).catch(() => { this.neu = true }) // naechste Aenderung versucht es wieder
    }, SICHERN_MS)
    this.timer.unref?.()
  }

  /** Beim Beenden: jetzt sichern. Wirft nie. */
  sichere(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    if (!this.neu) return
    this.neu = false
    try { writeFileAtomicSync(this.pfad, this.text()) } catch { /* entsteht beim naechsten Start neu */ }
  }
}
