// Welle 39 Punkt 4: KV-Cache je Chat beim Chatwechsel sichern/laden (nur mit --slot-save-path des Servers).
// Ohne das liest der Server bei A -> B -> A jedes Mal den ganzen Verlauf neu ein (ein Cache-Platz, --parallel 1). Mit Slot-Speicher:
// vor dem Wechsel den Platz des bisherigen Chats als forge-chat-<id>.bin sichern (hoechstens CHAT_SLOT_MAX Chats, aelteste fliegen
// raus und ihre Datei wird geloescht), beim Zurueckwechseln vor dem Vorwaermen laden. Ob das Laden wirklich traf, zeigt das
// anschliessende Vorwaermen (cache_n / prompt_n); unter SLOT_RESTORE_MIN_HIT schaltet sich die Funktion bis zum Neustart ab.
// Ohne --slot-save-path bzw. mit Einstellung aus: nichts. Merkliste in <Forge-Daten>/chat-slots.json (nur IDs, Modell, Zeit).
// Bewusst ohne Electron (testbar).
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { PrewarmResult } from '../core/types'
import { OWN_SLOT_FILE } from '../core/llm/engine'
import { writeFileAtomicSync } from '../core/fs-atomic'

/** Hoechstens so viele Chats haben eine gesicherte Slot-Datei. */
export const CHAT_SLOT_MAX = 4
/** Mindestanteil aus dem Cache nach dem Laden (wie beim Pruefer, pruefer.ts SLOT_RESTORE_MIN_HIT). */
export const CHAT_SLOT_MIN_HIT = 0.8

/** Dateiname der Chat-Sicherung (anders als die Pruefer-Sicherung forge-<id>.bin; nur [a-z0-9-]). */
export function chatSlotFile(sessionId: string): string {
  return `forge-chat-${sessionId.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 60) || 'x'}.bin`
}

interface Entry {
  sessionId: string
  model: string
  at: number
}

/** Modell-Kontext je Aufruf (Server-Adresse + Modell-ID); C = z. B. Settings['model']. */
export interface ChatSlotDeps<C extends { model: string }> {
  /** Einstellung an UND Server mit --slot-save-path (sonst passiert nichts). */
  enabled: (c: C) => boolean
  /** Welcher Chat liegt gerade vollstaendig auf dem Cache-Platz (KV-Register, Absender main:<id>)? */
  onSlot: (c: C) => string | undefined
  save: (c: C, file: string) => Promise<boolean>
  restore: (c: C, file: string) => Promise<boolean>
  /** Eigene Datei im Slot-Ordner loeschen (nur forge-*.bin). */
  cleanup: (file: string) => void
  /** Merkliste (JSON). Fehlt = nur im Speicher. */
  indexFile?: () => string
  now?: () => number
  max?: number
}

export interface SwitchResult {
  /** Bisheriger Chat gesichert (ID). */
  saved?: string
  /** Gesicherter Stand des Ziel-Chats geladen. null = nichts zu laden. */
  restored: boolean | null
}

export class ChatSlotCache<C extends { model: string }> {
  private list: Entry[] = []
  private loaded = false
  private off = false
  /** Treffer-Zaehler (Anzeige/Tests). */
  hits = 0
  misses = 0
  constructor(private d: ChatSlotDeps<C>) {}

  /** Nach schlechter Trefferquote bis zum Neustart aus. */
  get disabled(): boolean {
    return this.off
  }

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private load(): void {
    if (this.loaded) return
    this.loaded = true
    try {
      const f = this.d.indexFile?.()
      if (!f || !existsSync(f)) return
      const raw = JSON.parse(readFileSync(f, 'utf8')) as { entries?: unknown }
      if (Array.isArray(raw.entries)) {
        this.list = raw.entries.filter((e): e is Entry => !!e && typeof (e as Entry).sessionId === 'string' && typeof (e as Entry).model === 'string' && typeof (e as Entry).at === 'number').slice(-(this.d.max ?? CHAT_SLOT_MAX))
      }
    } catch { this.list = [] }
  }

  private persist(): void {
    try {
      const f = this.d.indexFile?.()
      if (!f) return
      mkdirSync(dirname(f), { recursive: true })
      writeFileAtomicSync(f, JSON.stringify({ entries: this.list }, null, 2))
    } catch { /* nur Komfort */ }
  }

  /** Wirksam (Einstellung an, --slot-save-path, nicht wegen schlechter Trefferquote abgeschaltet)? */
  enabled(c: C): boolean {
    return !this.off && this.d.enabled(c)
  }

  /** Chat, der gerade auf dem Cache-Platz liegt (undefined = unbekannt/fremd). */
  onSlotFor(c: C): string | undefined {
    return this.d.onSlot(c)
  }

  /** Gesicherte Chats (aelteste zuerst). */
  entries(): readonly Entry[] {
    this.load()
    return this.list
  }

  has(sessionId: string, model: string): boolean {
    this.load()
    return this.list.some((e) => e.sessionId === sessionId && e.model === model)
  }

  private drop(sessionId: string, deleteFile = true): void {
    const i = this.list.findIndex((e) => e.sessionId === sessionId)
    if (i < 0) return
    this.list.splice(i, 1)
    if (deleteFile) this.d.cleanup(chatSlotFile(sessionId))
  }

  /** Platz des Chats sichern (Wechsel weg, Beenden). Nie fatal. */
  async saveSession(sessionId: string, c: C): Promise<boolean> {
    if (this.off || !this.d.enabled(c)) return false
    this.load()
    const file = chatSlotFile(sessionId)
    if (!OWN_SLOT_FILE.test(file)) return false
    let ok = false
    try { ok = await this.d.save(c, file) } catch { ok = false }
    this.drop(sessionId, !ok)
    if (ok) {
      this.list.push({ sessionId, model: c.model, at: this.now() })
      while (this.list.length > (this.d.max ?? CHAT_SLOT_MAX)) {
        const old = this.list.shift()!
        this.d.cleanup(chatSlotFile(old.sessionId))
      }
    }
    this.persist()
    return ok
  }

  /**
   * Vor dem Vorwaermen bzw. einem Auftrag im Chat target (GPU-Slot gehalten): liegt ein anderer Chat auf dem Platz, ihn sichern;
   * hat target eine Sicherung fuer dasselbe Modell, sie laden. Danach prueft afterWarm mit dem Ergebnis des Vorwaermens die Trefferquote.
   * target '' = nur sichern (Entwurf ohne Chat wird vorgewaermt).
   */
  async switchTo(target: string, c: C): Promise<SwitchResult> {
    if (this.off || !this.d.enabled(c)) return { restored: null }
    this.load()
    const cur = this.d.onSlot(c)
    if (cur === target) {
      // liegt schon auf dem Platz: eine alte Sicherung waere ab jetzt veraltet (der Chat waechst weiter) - weg damit
      if (target && this.list.some((e) => e.sessionId === target)) {
        this.drop(target)
        this.persist()
      }
      return { restored: null }
    }
    const out: SwitchResult = { restored: null }
    if (cur && (await this.saveSession(cur, c))) out.saved = cur
    if (target && this.has(target, c.model)) {
      let ok = false
      try { ok = await this.d.restore(c, chatSlotFile(target)) } catch { ok = false }
      out.restored = ok
      // Sicherung verbraucht: ab jetzt liegt der Chat auf dem Platz (beim naechsten Wechsel weg wird frisch gesichert)
      this.drop(target)
      this.persist()
    }
    return out
  }

  /** Trefferquote nach dem Laden pruefen (Vorwaerm-Ergebnis). Zu niedrig = Funktion bis zum Neustart aus, Dateien weg. */
  afterWarm(sw: SwitchResult, warm: PrewarmResult | null): void {
    if (sw.restored !== true) return
    if (!warm?.ok) return
    const hit = warm.alreadyWarm ? 1 : (warm.promptTokens ?? 0) > 0 ? (warm.cachedTokens ?? 0) / warm.promptTokens! : 0
    if (hit >= CHAT_SLOT_MIN_HIT) {
      this.hits++
      return
    }
    this.misses++
    this.off = true
    for (const e of [...this.list]) this.d.cleanup(chatSlotFile(e.sessionId))
    this.list = []
    this.persist()
  }

  /** Chat geloescht: Sicherung entfernen. */
  forget(sessionId: string): void {
    this.load()
    this.drop(sessionId)
    this.persist()
  }
}
