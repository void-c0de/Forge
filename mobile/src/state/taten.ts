// Was man in der App tun kann, soweit es nicht schon im Store steht: Chats umbenennen, loeschen, abzweigen, zusammenfassen; Hintergrund;
// Gedaechtnis; Ordner und Dateien; einzelne Einstellungen des PCs. Kennt ein aelterer PC etwas nicht, sagt die App das in einem Satz.
import type { ChatFolders, FolderAction, TreeList } from '../../../src/core/ordner-types'
import type { RunFileDiff } from '../../../src/core/types'
import type { Kuerzung } from '../../../src/core/kuerzung'
import { vergissChats } from '../lib/offen'
import { CH, type BgTaskInfo, type MemoryPoint, type Session, type SessionSummary } from '../lib/types'
import { ausgabeNeu } from './laufend'
import { call, errText, getState, go, openSession, refreshSessions, set } from './store'
import { melde } from './ui'
import { startModus } from './startmodus'

const ZU_ALT = 'Dafür bitte Forge am PC aktualisieren.'
export const zuAlt = (e: unknown): boolean => /Nicht erlaubt über Fernzugriff|Unbekannter Kanal/.test(errText(e))
export const klartext = (e: unknown): string => (zuAlt(e) ? ZU_ALT : errText(e))
async function versuch<T>(f: () => Promise<T>, was: string): Promise<T | null> {
  try { return await f() } catch (e) { melde(zuAlt(e) ? ZU_ALT : `${was}: ${errText(e)}`); return null }
}

// ---- Chats ---------------------------------------------------------------------------------------------------------------------------
/** Name in der Liste und im offenen Chat. nurWo: nur dort, wo gerade dieser Name steht. */
const nenne = (id: string, n: { title: string; titleManual?: boolean }, nurWo?: string): void => {
  const neu = <T extends { id: string; title: string; titleManual?: boolean }>(x: T): T => (x.id === id && (nurWo === undefined || x.title === nurWo) ? { ...x, title: n.title, titleManual: n.titleManual } : x)
  set((s) => ({ sessions: s.sessions.map(neu), session: s.session && neu(s.session) }))
}
export async function umbenennen(id: string, titel: string): Promise<void> {
  const t = titel.trim()
  if (!t) return
  const { sessions, session } = getState()
  const alt = sessions.find((x) => x.id === id) ?? (session?.id === id ? session : null)
  nenne(id, { title: t, titleManual: true })
  const ok = await versuch(async () => { await call(CH.SESSION_RENAME, id, t); return true }, 'Umbenennen ging nicht')
  if (!ok && alt) nenne(id, alt, t) // der alte Name steht wieder da, ausser der Chat heisst inzwischen noch einmal anders
}
/** So lange laesst sich ein geloeschter Chat zurueckholen (wie TRASH_UNDO_MS am PC). */
export const PAPIERKORB_MS = 10_000
/** Wie am PC: erst in den Papierkorb, zehn Sekunden lang mit „Rückgängig“. Angefangener Text dieses Chats geht erst danach weg. */
export async function loeschen(s: SessionSummary): Promise<void> {
  const alt = getState().sessions
  if (getState().session?.id === s.id) { go('sessions'); set({ session: null }) }
  set({ sessions: alt.filter((x) => x.id !== s.id) })
  const wo = await versuch(async () => {
    try { await call(CH.SESSION_TRASH, s.id); return 'korb' } catch (e) { if (!zuAlt(e)) throw e }
    await call(CH.SESSION_DELETE, s.id) // aelterer PC ohne Papierkorb
    return 'weg'
  }, 'Löschen ging nicht')
  if (!wo) set({ sessions: alt })
  else if (wo === 'weg') { vergissChats([s.id]); melde('Gelöscht') } else {
    const uhr = setTimeout(() => vergissChats([s.id]), PAPIERKORB_MS)
    melde('Gelöscht', 'Rückgängig', () => {
      clearTimeout(uhr)
      void versuch(async () => { await call(CH.SESSION_RESTORE, s.id); return true }, 'Zurückholen ging nicht').then(async (ok) => {
        await refreshSessions()
        if (!ok && !getState().sessions.some((x) => x.id === s.id)) vergissChats([s.id]) // der Chat ist weg, dann auch sein angefangener Text
      })
    })
  }
  void refreshSessions()
}
/** Neuer Chat mit allem vor dieser Nachricht. */
export async function abzweigen(id: string, index: number): Promise<void> {
  const r = await versuch(() => call<{ session: Session }>(CH.SESSION_FORK, { sessionId: id, messageIndex: index }), 'Abzweigen ging nicht')
  if (!r?.session) return
  await refreshSessions()
  await openSession(r.session.id)
  melde('Neuer Chat ab hier')
}
/**
 * „Kontext verkleinern“ und /komprimieren. Welle 91: Im Chat steht sofort die Zeile „Fasst den Verlauf zusammen“, danach an derselben Stelle
 * das Ergebnis („Verlauf zusammengefasst: 42.000 → 6.200 Token, 85 % kürzer“) oder ein klarer Satz, warum nichts gekürzt wurde - dieselben
 * Worte wie am PC (src/core/kuerzung.ts). Die Zeile ist keine Nachricht und geht nie ans Modell.
 */
export async function verkleinern(id: string, fokus = ''): Promise<void> {
  if (getState().kuerzend[id]?.stand === 'laeuft') return
  const offen = getState().session
  const zeile: Kuerzung = { id: `k-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, method: 'summarize', at: Date.now(), nach: offen?.id === id ? offen.messages.length : Number.MAX_SAFE_INTEGER, stand: 'laeuft' }
  const setze = (k: Kuerzung): void => set((s) => ({ kuerzend: { ...s.kuerzend, [id]: k } }))
  setze(zeile)
  try {
    const r = await call<{ removedTokens?: number; before?: number; after?: number; text?: string } | null>(CH.CONTEXT_COMPRESS, { sessionId: id, method: 'summarize', id: zeile.id, ...(fokus.trim() ? { fokus: fokus.trim() } : {}) })
    // ein aelterer PC nennt keine Zahlen: dann steht nur „Verlauf zusammengefasst“ da
    const fertig: Kuerzung = { ...zeile, endAt: Date.now(), stand: r && r.removedTokens === 0 ? 'nichts' : 'fertig', ...(r?.before !== undefined && r.after !== undefined ? { before: r.before, after: r.after } : {}), ...(r?.text ? { text: r.text } : {}) }
    setze(fertig)
    await openSession(id)
    // steht die Zeile jetzt im gespeicherten Chat, braucht es die eigene nicht mehr (sonst käme sie nach dem Zurückspulen wieder zum Vorschein)
    if (getState().session?.id === id && getState().session?.kuerzungen?.some((k) => k.id === zeile.id)) set((s) => { const { [id]: eigene, ...rest } = s.kuerzend; return eigene?.id === zeile.id ? { kuerzend: rest } : {} })
  } catch (e) {
    setze({ ...zeile, endAt: Date.now(), stand: 'fehler', grund: klartext(e) })
  }
}
export async function schrittAbbrechen(runId: string, callId: string): Promise<void> {
  const ok = await versuch(() => call<boolean>(CH.STEP_ABORT, { runId, callId }), 'Abbrechen ging nicht')
  if (ok === false) melde('Der Schritt war gerade schon fertig')
}

// ---- Hintergrund ---------------------------------------------------------------------------------------------------------------------
export async function bgLaden(): Promise<void> { try { const l = await call<BgTaskInfo[]>(CH.BG_TASK_LIST, {}); if (Array.isArray(l)) set({ hintergrund: l }) } catch { /* aelterer PC */ } }
export async function bgStarten(prompt: string, o: { sessionId?: string; cwd?: string }): Promise<boolean> {
  const s = getState()
  // Aus einem Chat heraus gilt dessen Berechtigung, sonst die Einstellung fuer neue Chats
  const r = await versuch(async () => call<BgTaskInfo>(CH.BG_TASK_START, { ...o, prompt, mode: o.sessionId ? s.mode : await startModus(), ...(s.model ? { model: s.model } : {}) }), 'Ging nicht')
  if (r) { melde('Läuft im Hintergrund', 'Anzeigen', () => go('bg')); void bgLaden() }
  return !!r
}
export async function bgVerschieben(runId: string): Promise<void> {
  const r = await versuch(() => call<{ ok: boolean; error?: string }>(CH.BG_TASK_MOVE, { runId }), 'Ging nicht')
  if (r?.ok) { melde('Läuft im Hintergrund weiter', 'Anzeigen', () => go('bg')); void bgLaden() } else if (r?.error) melde(r.error)
}
export async function bgSchritt(runId: string, callId: string): Promise<void> {
  const r = await versuch(() => call<{ ok: boolean; error?: string }>(CH.BG_TASK_STEP, { runId, callId }), 'Ging nicht')
  if (r?.ok) { melde('Der Befehl läuft im Hintergrund weiter', 'Anzeigen', () => go('bg')); void bgLaden() } else if (r?.error) melde(r.error)
}
export async function bgHolen(t: BgTaskInfo): Promise<boolean> {
  const r = await versuch(() => call<{ ok: boolean; error?: string }>(CH.BG_TASK_FRONT, { id: t.id }), 'Ging nicht')
  if (r?.error) melde(r.error)
  void bgLaden()
  return !!r?.ok
}
export async function bgAnhalten(id: string): Promise<void> { if (await versuch(async () => { await call(CH.BG_TASK_STOP, { id }); return true }, 'Anhalten ging nicht')) melde('Angehalten'); void bgLaden() }
export async function bgWeg(id: string): Promise<void> { set((s) => ({ hintergrund: s.hintergrund.filter((t) => t.id !== id) })); await versuch(() => call(CH.BG_TASK_DISMISS, { id }), 'Ging nicht'); void bgLaden() }
/** Ausgabe ansehen; Rueckgabe beendet das Zusehen (dann schickt der PC nichts mehr). */
export function bgZusehen(id: string): () => void {
  void call<string>(CH.BG_TASK_OUTPUT, { id, zusehen: true }).then((t) => ausgabeNeu(id, t || ''), () => undefined)
  return () => { void call(CH.BG_TASK_OUTPUT, { id, zusehen: false }).catch(() => undefined) }
}

// ---- Gedaechtnis ---------------------------------------------------------------------------------------------------------------------
const memSetzen = (f: (m: MemoryPoint[]) => MemoryPoint[]): void => set((s) => ({ memory: f(s.memory) }))
export async function merken(titel: string, projekt: string | null = null): Promise<boolean> {
  const p = await versuch(() => call<MemoryPoint>(CH.MEMORY_ADD, { title: titel.trim(), body: '', project: projekt }), 'Merken ging nicht')
  if (p?.id) memSetzen((m) => [p, ...m.filter((x) => x.id !== p.id)])
  return !!p
}
export async function punktAendern(id: string, aenderung: { title?: string; body?: string; project?: string | null; tags?: string[]; /** Welle 85: „In jedem Chat zeigen“ an (benutzer) bzw. aus (null) */ art?: 'benutzer' | null }): Promise<boolean> {
  const alt = getState().memory
  const { art, ...rest } = aenderung
  memSetzen((m) => m.map((x) => { if (x.id !== id) return x; const n = { ...x, ...rest }; if (art) n.art = art; else if (art === null && n.art === 'benutzer') delete n.art; return n }))
  const p = await versuch(async () => (await call<MemoryPoint | null>(CH.MEMORY_UPDATE, { id, ...aenderung })) ?? true, 'Speichern ging nicht')
  if (!p) set({ memory: alt })
  return !!p
}
export async function vergessen(punkte: MemoryPoint[]): Promise<void> {
  const ids = new Set(punkte.map((p) => p.id))
  const alt = getState().memory
  memSetzen((m) => m.filter((x) => !ids.has(x.id)))
  const ok = await versuch(async () => { if (punkte.length === 1) await call(CH.MEMORY_DELETE, punkte[0]!.id); else await call(CH.MEMORY_DELETE, [...ids]); return true }, 'Vergessen ging nicht')
  if (!ok) { set({ memory: alt }); return }
  melde(punkte.length === 1 ? 'Vergessen' : `${punkte.length} Einträge vergessen`, 'Rückgängig', () => {
    memSetzen((m) => [...punkte, ...m.filter((x) => !ids.has(x.id))])
    void call(CH.MEMORY_RESTORE, punkte.length === 1 ? punkte[0] : punkte)
      .catch(() => Promise.all(punkte.map((p) => call(CH.MEMORY_ADD, { title: p.title, body: p.body, tags: p.tags, project: p.project })))) // aelterer PC
      .catch((e) => melde(klartext(e)))
  })
}

// ---- Ordner und Dateien --------------------------------------------------------------------------------------------------------------
export const ordnerVon = (sessionId: string): Promise<ChatFolders> => call(CH.FOLDERS_GET, { sessionId })
export const ordnerBekannt = (): Promise<{ name: string; path: string }[]> => call(CH.FOLDERS_RECENT)
export async function ordnerAendern(sessionId: string, action: FolderAction): Promise<boolean> { return !!(await versuch(async () => { await call(CH.FOLDERS_SET, { where: { sessionId }, action }); return true }, 'Ging nicht')) }
export const baum = (sessionId: string, folder: number, dir: string): Promise<TreeList> => call(CH.TREE_LIST, { scope: { sessionId }, folder, dir })
export const dateiLesen = (sessionId: string, path: string): Promise<unknown> => call(CH.FILE_READ, { sessionId, path })
export const dateiDiff = (runId: string, path: string): Promise<RunFileDiff> => call(CH.RUN_FILE_DIFF, { runId, path })

/** Die Webseite des Projekts, vom PC in Handy-Breite aufgenommen (main/handy-dienste.ts). bild null = es gibt keine Seite. */
export interface SeiteVomPc { adresse: string; titel: string; bild: string | null; seiten: string[]; fehler?: string }
export const seiteVomPc = (sessionId: string, adresse?: string): Promise<SeiteVomPc> => call(CH.REMOTE_SEITE, { sessionId, breite: Math.min(600, Math.max(320, window.innerWidth)), ...(adresse ? { adresse } : {}) })

const DATEI_MAX = 8 * 1024 * 1024
/** Datei vom Handy auf den PC legen (dort unter <Daten>/attachments). Rueckgabe: Pfad am PC. */
export async function dateiHoch(f: File): Promise<string | null> {
  if (f.size > DATEI_MAX) { melde(`„${f.name}“ ist zu groß (höchstens 8 MB)`); return null }
  const daten = await new Promise<string>((ok, nein) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, '')); r.onerror = () => nein(r.error); r.readAsDataURL(f) })
  return versuch(async () => (await call<{ path: string }>(CH.REMOTE_DATEI, { name: f.name, base64: daten })).path, `„${f.name}“ ging nicht`)
}

// ---- Einstellungen des PCs -----------------------------------------------------------------------------------------------------------
export function einstellung<T>(st: Record<string, unknown> | null, weg: string): T | undefined {
  let o: unknown = st
  for (const k of weg.split('.')) o = o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined
  return o as T | undefined
}
/** Genau einen Wert aendern: erst den frischen Stand holen, damit nichts anderes ueberschrieben wird. */
export async function einstellen(weg: string, wert: unknown): Promise<void> {
  const setze = (o: Record<string, unknown>): Record<string, unknown> => {
    const neu = structuredClone(o)
    const k = weg.split('.')
    let z = neu
    for (const x of k.slice(0, -1)) z = (z[x] = { ...((z[x] as Record<string, unknown>) ?? {}) }) as Record<string, unknown>
    z[k[k.length - 1]!] = wert
    return neu
  }
  const alt = getState().pcSettings
  if (alt) set({ pcSettings: setze(alt) })
  const r = await versuch(async () => call<Record<string, unknown>>(CH.SETTINGS_SET, setze(await call<Record<string, unknown>>(CH.SETTINGS_GET))), 'Speichern ging nicht')
  if (r && typeof r === 'object') set({ pcSettings: r }); else if (!r) set({ pcSettings: alt })
}
