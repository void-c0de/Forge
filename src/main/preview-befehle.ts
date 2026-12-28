// Zeitleiste der Vorschau: was ein Befehl (npm create, sed, Build) an den Dateien aendert, sagt er nicht - es wird davor und danach
// nachgesehen. Vor dem Befehl: Liste der Dateien (Groesse, Zeiten) und, bei Webprojekten, eine Kopie der Inhalte, damit „Vorher“ stimmt.
// Danach: neu, anders, weg. Die Kopien liegen unter <Daten>/vorschau-vorher/ (nicht in der Datensicherung), nur fuer die zuletzt benutzten
// Chats, und werden je Datei nur erneuert, wenn sie sich geaendert hat. Ohne Electron (test/w74-vorschau-befehle.test.ts).
import { constants, readFileSync, rmSync } from 'node:fs'
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { BefehlsHaken } from '../core/types'
import { GEHEIM } from './preview-geheim' // Geheimnisse wandern nie in die Zeitleiste
import { DATEI_MAX_BYTES } from './preview-verlauf'

/** Mehr Dateien sieht sich die Zeitleiste nicht an: dann zaehlen nur die Ordner der offenen Seite. */
export const DATEIEN_MAX = 6000
export const KOPIEN_MAX_BYTES = 64 * 1024 * 1024
const CHATS_MAX = 2
const TIEFE_MAX = 14
/** Ordner, die niemand von Hand anfasst. dist, build und out gehoeren dazu: ein Build soll einen Punkt bekommen. */
const OHNE = /^(node_modules|bower_components|__pycache__|venv|target|coverage|\..*)$/i
const WEB = /\.(html?|jsx|tsx|vue|svelte|astro|css|scss|less)$|^package\.json$/i

export type Art = 'created' | 'modified' | 'deleted'
export interface Geaendert { path: string; kind: Art; /** Inhalt davor; null = gab es nicht, undefined = nicht bekannt */ vorher: () => Buffer | null | undefined }
interface Eintrag { groesse: number; m: number; c: number; kopie?: string }
interface Inventar { dateien: Map<string, Eintrag>; /** Kopien, aus denen nur noch das letzte Ergebnis liest */ muell: string[] }

async function alle<T>(l: readonly T[], n: number, f: (x: T) => Promise<void>): Promise<void> {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, l.length) }, async () => { while (i < l.length) await f(l[i++]!) }))
}

/** Dateien unter den Ordnern mit Groesse und Zeiten; null = zu viele. */
async function liste(ordner: readonly string[], tief = true): Promise<Map<string, Eintrag> | null> {
  const pfade: string[] = []
  let ebene = [...ordner]
  for (let t = 0; ebene.length && t < (tief ? TIEFE_MAX : 1); t++) {
    const naechste: string[] = []
    let zuViel = false
    await alle(ebene, 16, async (dir) => {
      if (zuViel) return
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (e.isDirectory()) { if (!OHNE.test(e.name)) naechste.push(join(dir, e.name)) } else if (e.isFile() && !GEHEIM.test(e.name)) pfade.push(join(dir, e.name))
      }
      zuViel = pfade.length > DATEIEN_MAX || naechste.length > DATEIEN_MAX
    })
    if (zuViel) return null
    ebene = naechste
  }
  const out = new Map<string, Eintrag>()
  await alle(pfade, 32, async (p) => { const s = await stat(p).catch(() => null); if (s?.isFile()) out.set(p, { groesse: s.size, m: s.mtimeMs, c: s.ctimeMs }) })
  return out
}
const gleich = (a: Eintrag, b: Eintrag): boolean => a.groesse === b.groesse && a.m === b.m && a.c === b.c

export class BefehlsStand {
  private inventare = new Map<string, Inventar>()
  private nr = 0
  constructor(private readonly root: () => string) {}

  private dir(sessionId: string): string { return join(this.root(), sessionId.replace(/[^A-Za-z0-9_-]/g, '_')) }
  /** Beim Start: Kopien des letzten Programmlaufs braucht niemand mehr. */
  leeren(): void { try { rmSync(this.root(), { recursive: true, force: true }) } catch { /* beim naechsten Mal */ } }

  private async nachsehen(ordner: readonly string[], wichtig: Iterable<string>): Promise<Map<string, Eintrag>> {
    return (await liste(ordner)) ?? (await liste([...new Set([...wichtig].map((p) => dirname(p)))].slice(0, 60), false)) ?? new Map<string, Eintrag>()
  }

  /** Vor einem Befehl. wichtig = Dateien der offenen Seite und der Zeitleiste (kommen zuerst), web = sicher ein Webprojekt. */
  async vorher(sessionId: string, ordner: readonly string[], o: { wichtig?: Iterable<string>; web?: boolean } = {}): Promise<void> {
    const wichtig = new Set(o.wichtig ?? [])
    const alt = this.inventare.get(sessionId)
    const neu = await this.nachsehen(ordner, wichtig)
    this.inventare.delete(sessionId) // zuletzt benutzt steht hinten
    this.inventare.set(sessionId, { dateien: neu, muell: [] })
    for (const k of alt?.muell ?? []) await rm(k, { force: true }).catch(() => undefined)
    for (const [id] of this.inventare) if (this.inventare.size > CHATS_MAX) { this.inventare.delete(id); await rm(this.dir(id), { recursive: true, force: true }).catch(() => undefined) }
    if (!o.web && ![...neu.keys()].some((p) => WEB.test(basename(p)))) return
    const dir = this.dir(sessionId)
    await mkdir(dir, { recursive: true }).catch(() => undefined)
    let bytes = 0
    const holen: string[] = []
    const rang = (p: string): number => (wichtig.has(p) ? 0 : WEB.test(basename(p)) ? 1 : 2)
    for (const [p, e] of [...neu].sort((a, b) => rang(a[0]) - rang(b[0]) || a[1].groesse - b[1].groesse)) {
      if (e.groesse > DATEI_MAX_BYTES || (bytes += e.groesse) > KOPIEN_MAX_BYTES) continue
      const v = alt?.dateien.get(p)
      if (v?.kopie && gleich(v, e)) e.kopie = v.kopie
      else holen.push(p)
    }
    await alle(holen, 16, async (p) => {
      const ziel = join(dir, `${++this.nr}`)
      const war = alt?.dateien.get(p)?.kopie
      if (await copyFile(p, ziel, constants.COPYFILE_FICLONE).then(() => true, () => false)) neu.get(p)!.kopie = ziel
      if (war) await rm(war, { force: true }).catch(() => undefined)
    })
    for (const [p, v] of alt?.dateien ?? []) if (v.kopie && !neu.has(p)) await rm(v.kopie, { force: true }).catch(() => undefined)
  }

  /** Nach dem Befehl (und noch einmal am Ende des Auftrags: Prozesse im Hintergrund): was sich seitdem geaendert hat. */
  async nachher(sessionId: string, ordner: readonly string[], wichtig: Iterable<string> = []): Promise<Geaendert[]> {
    const inv = this.inventare.get(sessionId)
    if (!inv) return []
    const jetzt = await this.nachsehen(ordner, wichtig)
    const out: Geaendert[] = []
    const lesen = (e: Eintrag) => (): Buffer | undefined => { try { return e.kopie ? readFileSync(e.kopie) : undefined } catch { return undefined } }
    for (const [p, e] of jetzt) {
      const v = inv.dateien.get(p)
      if (!v) out.push({ path: p, kind: 'created', vorher: () => null })
      else if (!gleich(v, e)) out.push({ path: p, kind: 'modified', vorher: lesen(v) })
      else e.kopie = v.kopie
    }
    // „Weg“ nur, wenn die Datei wirklich fehlt (nicht, weil der Ordner inzwischen zu gross zum Nachsehen ist)
    for (const [p, v] of inv.dateien) if (!jetzt.has(p) && (await stat(p).then(() => false, (x: NodeJS.ErrnoException) => x.code === 'ENOENT'))) out.push({ path: p, kind: 'deleted', vorher: lesen(v) })
    // Neuer Ausgangspunkt; die alten Kopien bleiben liegen, bis vorher() aufraeumt (die Rueckgabe liest noch daraus)
    for (const g of out) { const k = inv.dateien.get(g.path)?.kopie; if (k) inv.muell.push(k) }
    inv.dateien = jetzt
    return out
  }
}

/** Kurzer Name eines Befehls fuer einen Punkt: „npm create vite“, „sed“, „python bau.py“. */
export function befehlsName(command: string): string {
  const teile = command.split(/&&|\|\||;|\n/).map((t) => t.trim()).filter(Boolean)
  const wahl = teile.find((t) => !/^(cd|pushd|set-location|export|set|mkdir)\b/i.test(t)) ?? teile[0] ?? ''
  const w = (wahl.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((x) => x.replace(/^["']|["']$/g, ''))
  while (w[0] && /^[A-Za-z_]\w*=/.test(w[0])) w.shift()
  const prog = (w.shift() ?? '').replace(/\\/g, '/').split('/').pop()!.replace(/\.(exe|cmd|bat|ps1)$/i, '')
  const mit = /^(npm|pnpm|yarn|bun|npx|bunx|git|python3?|py|node|deno|php|ruby|make|dotnet|cargo|go)$/i.test(prog) ? w.filter((x) => !x.startsWith('-') && !/^\.{1,2}[\\/]?$/.test(x)).slice(0, /^(npm|pnpm|yarn|bun|npx|bunx)$/i.test(prog) ? 2 : 1) : []
  const name = [prog, ...mit.map((x) => x.replace(/(.)@[\w.^~-]+$/, '$1').replace(/\\/g, '/').replace(/^.*\/(?=[^/]+\.\w+$)/, ''))].join(' ')
  return name.length > 34 ? `${name.slice(0, 33)}…` : name
}

/** Der Kern ruft das um jeden Befehl herum (core/agent.ts); eingehaengt von preview-wire.ts. */
export const befehlsHaken: BefehlsHaken = { vorher: async () => undefined, nachher: async () => undefined }
