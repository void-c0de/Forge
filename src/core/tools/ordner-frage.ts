// Welle 74: Statt „Pfad außerhalb des Projekts“ fragt Forge: „Darf Forge in den Ordner „design-system“ schauen?“. Nach dem Ja kommt der
// Ordner ins Projekt und DERSELBE Werkzeug-Aufruf laeuft weiter; nach einem Nein bekommt das Modell einen kurzen Hinweis. Mehrere
// Aufrufe in denselben Ordner = eine Frage, ein Nein gilt fuer den ganzen Lauf. Die Frage laeuft ueber denselben Weg wie ask_user
// (Karte am PC, App, Benachrichtigung, Hintergrund-Aufgaben) - vor der Freigabe-Frage und vor der Sicherung der Datei.
import { statSync, existsSync } from 'node:fs'
import { dirname, join, win32 } from 'node:path'
import type { AskAnswer, AskQuestion, FolderAccess, ProjectFolder, ToolContext, ToolDefinition } from '../types'
import { fremdeFreigabe, ordnerName, ordnerSperre, echterPfad, relIn, type OrdnerSatz } from '../ordner'
import { echtesFs, pfadInfo } from './paths'
import { READ_BATCH_MAX } from './read_file'
import { befehlUndNurLesen } from './nur-lesen'

/** Welches Argument ist ein Pfad, und was will das Werkzeug dort? */
const PFAD: Record<string, { arg: string; access: FolderAccess }> = {
  read_file: { arg: 'path', access: 'lesen' }, list_files: { arg: 'path', access: 'lesen' }, grep: { arg: 'path', access: 'lesen' },
  outline: { arg: 'path', access: 'lesen' }, find_symbol: { arg: 'path', access: 'lesen' }, browser_check: { arg: 'path', access: 'lesen' },
  learn_from_file: { arg: 'path', access: 'lesen' }, write_file: { arg: 'path', access: 'aendern' }, edit_file: { arg: 'path', access: 'aendern' },
  multi_edit: { arg: 'path', access: 'aendern' }, run_command: { arg: 'cwd', access: 'aendern' }, run_background: { arg: 'cwd', access: 'aendern' },
  save_page: { arg: 'dir', access: 'aendern' }, crawl_site: { arg: 'dir', access: 'aendern' }, github_fetch_repo: { arg: 'dir', access: 'aendern' }
}
/** Alle Pfade eines Aufrufs und das noetige Recht (read_file nennt mit files bis zu 5 auf einmal); leer = der Aufruf nennt keinen Pfad. */
export function pfadArgumente(name: string, args: Record<string, unknown>, kind: ToolDefinition['kind']): { path: string; access: FolderAccess }[] {
  const d = PFAD[name]
  if (!d) return []
  const access = name === 'find_symbol' && kind === 'write' ? 'aendern' : d.access
  const stapel = name === 'read_file' && Array.isArray(args.files) && args.files.length ? args.files.slice(0, READ_BATCH_MAX).map((f) => (f as { path?: unknown } | null)?.path) : [args[d.arg]]
  return stapel.filter((v): v is string => typeof v === 'string' && !!v.trim()).map((v) => ({ path: v.trim().replace(/^["']|["']$/g, ''), access }))
}

const MARKEN = ['.git', 'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'CMakeLists.txt', 'forge.json', 'composer.json']
const istOrdner = (p: string): boolean => { try { return statSync(p).isDirectory() } catch { return false } }

/** Welcher Ordner wird vorgeschlagen? Das Projekt, in dem der Pfad liegt (git bzw. package.json …), sonst sein Ordner - kein tiefer Unterordner. */
export function ordnerVorschlag(real: string, access: FolderAccess, sperre: (p: string) => string | null, fremd = false): { path: string } | { refusal: string } | null {
  // Fremde Netzwerk-Freigabe: nur nach dem Text entscheiden, nachgesehen wird erst nach dem Ja
  if (fremd) {
    const ziel = win32.extname(real) ? win32.dirname(real) : real
    const no = ordnerSperre(ziel, { platform: 'win32' })
    return no ? { refusal: no } : { path: ziel }
  }
  let start = istOrdner(real) ? real : dirname(real)
  if (!istOrdner(start)) {
    if (access === 'lesen') return null // gibt es nicht - dafuer niemanden fragen
    while (!istOrdner(start) && dirname(start) !== start) start = dirname(start)
  }
  const no = sperre(start)
  if (no) return { refusal: no }
  for (const marks of [['.git'], MARKEN]) {
    for (let d = start; ; d = dirname(d)) {
      if (sperre(d)) break
      if (marks.some((m) => existsSync(join(d, m)))) return { path: d }
      if (dirname(d) === d) break
    }
  }
  return { path: start }
}

export const ORDNER_JA_LESEN = 'Ja, nur lesen'
export const ORDNER_JA_AENDERN = 'Ja, und dort auch ändern'
export const ORDNER_NEIN = 'Nein'

export function ordnerFrageKarte(path: string): AskQuestion {
  const name = ordnerName(path)
  return {
    header: 'Ordner',
    question: `Darf Forge in den Ordner „${name}“ schauen?`,
    multiSelect: false,
    folder: { name, path },
    options: [
      { label: ORDNER_JA_LESEN, description: 'Kommt zum Projekt dazu' },
      { label: ORDNER_JA_AENDERN, description: 'Kommt zum Projekt dazu' },
      { label: ORDNER_NEIN, description: 'Forge arbeitet ohne den Ordner weiter' }
    ]
  }
}

export interface OrdnerFragen {
  /** null = der Aufruf darf laufen (kein Pfad, erlaubt oder gerade erlaubt worden), sonst der Satz fuer das Modell. */
  klaeren(name: string, args: Record<string, unknown>, kind: ToolDefinition['kind']): Promise<string | null>
  /** Muesste fuer diesen Aufruf gefragt bzw. abgelehnt werden? (dann nicht schon vorab parallel starten) */
  offen(name: string, args: Record<string, unknown>, kind: ToolDefinition['kind']): boolean
  /** Hat der Benutzer beim letzten klaeren() Nein gesagt (oder es frueher schon getan)? */
  neinGesagt(): boolean
}

export function ordnerFragen(o: { folders?: OrdnerSatz; ask: ToolContext['askUser']; add?: (f: ProjectFolder) => void; refusal?: (path: string) => string | null; signal: AbortSignal }): OrdnerFragen {
  const { folders } = o
  if (!folders) return { klaeren: async () => null, offen: () => false, neinGesagt: () => false }
  const sperre = o.refusal ?? ((p: string) => ordnerSperre(p, { env: process.env }))
  const fs = folders.fs ?? echtesFs
  const laeuft = new Map<string, Promise<string | null>>()
  const nein: { path: string; text: string }[] = []
  let abgelehnt = false

  const fragen = async (path: string): Promise<string | null> => {
    const q = ordnerFrageKarte(path)
    let onAbort: (() => void) | null = null
    const abbruch = new Promise<null>((r) => {
      onAbort = () => r(null)
      o.signal.addEventListener('abort', onAbort, { once: true })
    })
    let a: AskAnswer[] | null = null
    try { a = o.signal.aborted ? null : await Promise.race([o.ask!([q]), abbruch]) } catch { a = null } finally { o.signal.removeEventListener('abort', onAbort!) }
    if (!a) return `Die Frage nach dem Ordner „${q.folder!.name}“ blieb unbeantwortet – arbeite ohne ihn weiter.`
    const pick = a[0]?.selected[0]
    if (pick === 0 || pick === 1) {
      try { o.add!({ path, access: pick === 1 ? 'aendern' : 'lesen' }); return null } catch (e) { return `Der Ordner „${q.folder!.name}“ ließ sich nicht aufnehmen: ${(e as Error).message}` }
    }
    const other = a[0]?.other?.trim()
    const text = `Der Benutzer möchte nicht, dass Forge in den Ordner „${q.folder!.name}“ (${path}) schaut. Arbeite ohne ihn weiter und versuche es dort nicht noch einmal.${other ? ` Er schreibt dazu: ${other}` : ''}`
    nein.push({ path, text })
    return text
  }

  return {
    offen: (name, args, kind) => pfadArgumente(name, args, kind).some((p) => !pfadInfo(folders, p.path, p.access).ok),
    neinGesagt: () => abgelehnt,
    async klaeren(name, args, kind) {
      abgelehnt = false
      const pfade = pfadArgumente(name, args, kind)
      if (pfade.length || kind === 'exec') await folders.bereit?.()
      const befehl = befehlUndNurLesen(folders, name, args)
      if (befehl?.art === 'schreibt') return befehl.satz
      const saetze: string[] = []
      for (const p of pfade) { const satz = await einen(p); if (satz) saetze.push(satz) }
      abgelehnt = saetze.some((x) => nein.some((n) => n.text === x))
      // Mehrere Dateien auf einmal: solange eine davon gelesen werden darf, laeuft der Aufruf (die anderen melden sich darin einzeln)
      return saetze.length && saetze.length === pfade.length ? [...new Set(saetze)].join('\n') : null
    }
  }

  async function einen(p: { path: string; access: FolderAccess }): Promise<string | null> {
    const z = pfadInfo(folders!, p.path, p.access)
    if (z.ok) return null
    if (z.why !== 'outside') return z.message
    const fremd = fremdeFreigabe(folders!, z.abs!)
    const real = fremd ? z.abs! : echterPfad(z.abs!, fs, folders!.platform) ?? z.abs!
    const schon = nein.find((n) => relIn(n.path, real, folders!.platform) !== null)
    if (schon) return schon.text
    const v = ordnerVorschlag(real, p.access, sperre, fremd)
    if (!v) return `${p.path} gibt es nicht (und es läge außerhalb der Ordner dieses Projekts).`
    if ('refusal' in v) return `${z.message}. ${v.refusal}`
    if (!o.ask || !o.add) return z.message
    const k = folders!.platform === 'win32' || process.platform === 'win32' ? v.path.toLowerCase() : v.path
    let f = laeuft.get(k)
    if (!f) { f = fragen(v.path).finally(() => laeuft.delete(k)); laeuft.set(k, f) }
    const antwort = await f
    if (antwort) return antwort
    const danach = pfadInfo(folders!, p.path, p.access)
    return danach.ok ? null : danach.message
  }
}
