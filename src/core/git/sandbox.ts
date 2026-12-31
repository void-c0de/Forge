// Welle 46c: Sandkasten-Lauf - der Agent arbeitet in einem eigenen git-Worktree statt im Projektordner des Benutzers.
//
// Ablauf:
//   1. Start: Schnappschuss des Arbeitsbaums des Benutzers (wie der git-Checkpoint: ueber einen temporaeren Index, inkl.
//      nicht committeter und unversionierter, nicht ignorierter Dateien) = Ausgangsstand "base". ENTSCHEIDUNG: der Agent soll
//      sehen, was der Benutzer sieht - darum startet der Worktree auf diesem Schnappschuss und nicht auf HEAD. Ignorierte Dateien
//      (node_modules, Build-Ausgaben) kommen NICHT mit; ein vorhandener node_modules-Ordner (Repo-Wurzel bzw. Projektordner) wird
//      als Verknuepfung eingehaengt, damit Tests/Build laufen. `git worktree add --detach <Daten>/worktrees/<runId> <base>`.
//      Branch, Index (Staging) und Arbeitsbaum des Benutzers bleiben unberuehrt. Die Commits haengen an refs/forge-sandbox/<runId>.
//   2. Ende: Schnappschuss des Worktrees ("after", Elternteil base); Unterschied base -> after = Gesamt-Diff des Laufs.
//   3. Uebernehmen: passt der Patch sauber (git apply --check), wird er mit git apply in den Arbeitsordner gespielt. Sonst 3-Wege-
//      Zusammenfuehrung je Datei (git merge-file: dein Stand / Ausgangsstand / Sandkasten). ENTSCHEIDUNG: kein `git apply --3way`,
//      weil das den Index (Staging) des Benutzers veraendert und bei nicht committeten Aenderungen in derselben Datei scheitert.
//      Konflikte bekommen Konfliktmarker (<<<<<<< / >>>>>>>); Binaerdateien und Loeschen-gegen-Aendern bleiben unveraendert -
//      beides wird als Konflikt gemeldet. Danach wird der Worktree entfernt.
//   4. Verwerfen: Worktree entfernen, nichts im Projekt aendern.
//   5. Forge-Start: erledigte/verwaiste Worktree-Ordner entfernen, `git worktree prune` je Repo.
// Nie pushen, nie committen auf einen Branch des Benutzers.
import { execFile } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { GIT_TIMEOUT_MS, SANDBOX_REF_PREFIX, type GitFileChange, type SandboxInfo } from '../types'
import { diffFiles, git, gitExecutable, indexKopie, repoRoot, snapshotTree } from './checkpoint'

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,100}$/
const SNAPSHOT_ENV = { GIT_AUTHOR_NAME: 'Forge', GIT_AUTHOR_EMAIL: 'forge@localhost', GIT_COMMITTER_NAME: 'Forge', GIT_COMMITTER_EMAIL: 'forge@localhost' }
/** Diese ignorierten Ordner werden als Verknuepfung in den Worktree gehaengt (sonst fehlten Abhaengigkeiten fuer Tests/Build). */
export const SANDBOX_LINK_DIRS = ['node_modules']
/** Groesste Datei, die der Vergleich zeigt (Bytes). */
const COMPARE_MAX = 512 * 1024

export type SandboxStart = { ok: true; info: SandboxInfo; cwd: string } | { ok: false; reason: 'nogit' | 'nohead' | 'error'; message: string }

/** git-Aufruf mit Rohbytes (Dateiinhalte: Binaerdateien duerfen nicht als UTF-8 verfaelscht werden). null = Fehler. */
function gitBlob(root: string, commit: string, path: string): Promise<Buffer | null> {
  return new Promise((done) => {
    const file = gitExecutable()
    if (!file) return done(null)
    execFile(file, ['cat-file', 'blob', `${commit}:${path}`], { cwd: root, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024, timeout: GIT_TIMEOUT_MS, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout) => {
      done(err ? null : (stdout as Buffer))
    })
  })
}

/** Pfad aus git (relativ zur Wurzel) sicher aufloesen - nie ausserhalb der Wurzel. */
function inRoot(root: string, rel: string): string | null {
  const abs = resolve(root, rel)
  const r = relative(resolve(root), abs)
  if (!r || isAbsolute(r) || r === '..' || r.startsWith('..' + sep)) return null
  return abs
}

const readOrNull = (p: string): Buffer | null => {
  try {
    return lstatSync(p).isFile() ? readFileSync(p) : null
  } catch {
    return null
  }
}
const isBinary = (b: Buffer | null): boolean => !!b && b.subarray(0, 8000).includes(0)
const same = (a: Buffer | null, b: Buffer | null): boolean => (a === null || b === null ? a === b : a.equals(b))

/** Schnappschuss des Worktrees ohne die eingehaengten Verknuepfungen (sonst erschienen sie als neue Dateien im Diff). */
async function snapshotWorktree(dir: string, message: string, parent: string): Promise<string | null> {
  const idx = await git(dir, ['rev-parse', '--git-path', 'index'])
  if (idx.code !== 0) return null
  const realIndex = resolve(dir, idx.stdout.trim())
  const tmp = mkdtempSync(join(tmpdir(), 'forge-sandbox-'))
  try {
    const tmpIndex = join(tmp, 'index')
    indexKopie(realIndex, tmpIndex)
    const env = { GIT_INDEX_FILE: tmpIndex }
    const links = await linkedPaths(dir)
    // Kein Ausschluss-Pfad beim add: ist die Verknuepfung per .gitignore ignoriert, bricht git add bei ausdruecklicher Nennung ab.
    if ((await git(dir, ['add', '-A', '--', '.'], { env })).code !== 0) return null
    // Verknuepfungen (falls nicht ignoriert, z. B. Muster "node_modules/") wieder aus dem temporaeren Index nehmen
    for (const p of links) await git(dir, ['rm', '-q', '--cached', '--ignore-unmatch', '--', p], { env })
    const tree = await git(dir, ['write-tree'], { env })
    if (tree.code !== 0) return null
    const c = await git(dir, ['commit-tree', tree.stdout.trim(), '-p', parent, '-m', message], { env: SNAPSHOT_ENV })
    return c.code === 0 && /^[0-9a-f]{40,64}$/.test(c.stdout.trim()) ? c.stdout.trim() : null
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }) } catch { /* harmlos */ }
  }
}

/** Von Forge eingehaengte Verknuepfungen im Worktree (relativ, mit /) - linkDeps merkt sie sich im Verwaltungsordner des Worktrees. */
async function linkedPaths(dir: string): Promise<string[]> {
  const gd = await git(dir, ['rev-parse', '--git-dir'])
  if (gd.code !== 0) return []
  try {
    const list = readFileSync(join(resolve(dir, gd.stdout.trim()), 'forge-links'), 'utf8').split('\n').map((x) => x.trim()).filter(Boolean)
    return list.filter((l) => {
      try { return lstatSync(join(dir, l)).isSymbolicLink() } catch { return false }
    })
  } catch {
    return []
  }
}

/** node_modules aus dem Projekt als Verknuepfung in den Worktree haengen (Repo-Wurzel und Projektordner). */
async function linkDeps(root: string, dir: string, sub: string): Promise<void> {
  const linked: string[] = []
  const subs = sub ? ['', sub] : ['']
  for (const s of subs) {
    for (const name of SANDBOX_LINK_DIRS) {
      const src = join(root, s, name)
      const dst = join(dir, s, name)
      try {
        if (!statSync(src).isDirectory() || existsSync(dst)) continue
        mkdirSync(dirname(dst), { recursive: true })
        symlinkSync(src, dst, process.platform === 'win32' ? 'junction' : 'dir')
        linked.push([s, name].filter(Boolean).join('/'))
      } catch { /* ohne Verknuepfung weiter */ }
    }
  }
  if (!linked.length) return
  const gd = await git(dir, ['rev-parse', '--git-dir'])
  if (gd.code === 0) {
    try { writeFileSync(join(resolve(dir, gd.stdout.trim()), 'forge-links'), linked.join('\n') + '\n') } catch { /* nur Diff-Anzeige betroffen */ }
  }
}

/**
 * Sandkasten anlegen. cwd = Projektordner des Benutzers, baseDir = <Daten>/worktrees. Wirft nie.
 * ok:false mit reason 'nogit' (kein git/kein Repo) bzw. 'nohead' (Repo ohne ersten Commit) - der Lauf arbeitet dann normal.
 */
export async function createSandbox(cwd: string, runId: string, baseDir: string): Promise<SandboxStart> {
  try {
    if (!RUN_ID_RE.test(runId)) return { ok: false, reason: 'error', message: 'Ungültige Lauf-ID.' }
    const root = await repoRoot(cwd)
    if (!root) return { ok: false, reason: 'nogit', message: 'Keine Kopie angelegt: Das Projekt benutzt kein git (oder git fehlt). Forge arbeitet direkt in deinem Projekt.' }
    const headR = await git(root, ['rev-parse', '--verify', '-q', 'HEAD^{commit}'])
    if (headR.code !== 0) return { ok: false, reason: 'nohead', message: 'Keine Kopie angelegt: In git gibt es noch keinen Commit. Forge arbeitet direkt in deinem Projekt.' }
    const head = headR.stdout.trim()
    const base = await snapshotTree(root, `Forge: Sandkasten-Ausgangsstand ${runId}`, [head])
    if (!base) return { ok: false, reason: 'error', message: 'Keine Kopie angelegt: Der Stand des Projekts ließ sich nicht festhalten. Forge arbeitet direkt in deinem Projekt.' }
    const ref = SANDBOX_REF_PREFIX + runId
    if ((await git(root, ['update-ref', ref, base])).code !== 0) return { ok: false, reason: 'error', message: 'Keine Kopie angelegt: git ließ es nicht zu. Forge arbeitet direkt in deinem Projekt.' }
    const dir = join(resolve(baseDir), runId)
    mkdirSync(resolve(baseDir), { recursive: true })
    const add = await git(root, ['worktree', 'add', '--detach', '--quiet', dir, base])
    if (add.code !== 0) {
      await git(root, ['update-ref', '-d', ref])
      return { ok: false, reason: 'error', message: `Keine Kopie angelegt: git meldet „${add.stderr.trim().split('\n')[0] ?? ''}“. Forge arbeitet direkt in deinem Projekt.` }
    }
    // Welle 87: git nennt den Unterordner selbst. Selbst gerechnet stimmt er nicht, wenn cwd ueber eine Verknuepfung oder einen Windows-Kurznamen
    // (RUNNER~1) kommt - git loest die Wurzel auf, der Lauf haette dann ausserhalb der Kopie gearbeitet.
    const pre = await git(cwd, ['rev-parse', '--show-prefix'])
    const sub = (pre.code === 0 ? pre.stdout.replace(/\r?\n$/, '') : relative(root, resolve(cwd)).split(sep).join('/')).replace(/\/$/, '')
    await linkDeps(root, dir, sub)
    const info: SandboxInfo = { runId, root, sub, dir, base, state: 'running', files: [], createdAt: Date.now() }
    return { ok: true, info, cwd: sub ? join(dir, ...sub.split('/')) : dir }
  } catch (e) {
    return { ok: false, reason: 'error', message: `Keine Kopie angelegt: ${(e as Error).message}` }
  }
}

/** Laufende: Endstand festhalten, Aenderungsliste bilden, state -> open. Fehlt der Worktree, bleibt die Liste leer. Wirft nie. */
export async function finishSandbox(info: SandboxInfo): Promise<SandboxInfo> {
  if (info.state !== 'running') return info
  if (!existsSync(info.dir)) return { ...info, state: 'open' }
  const after = await snapshotWorktree(info.dir, `Forge: Sandkasten-Endstand ${info.runId}`, info.base)
  if (!after) return { ...info, state: 'open' }
  await git(info.root, ['update-ref', SANDBOX_REF_PREFIX + info.runId, after]) // haelt base (Elternteil) und after
  return { ...info, after, files: await diffFiles(info.root, info.base, after), state: 'open' }
}

/** Worktree und Ref entfernen (idempotent). */
async function removeWorktree(info: Pick<SandboxInfo, 'root' | 'dir' | 'runId'>): Promise<void> {
  if (existsSync(info.root)) {
    await git(info.root, ['worktree', 'remove', '--force', '--force', info.dir])
    await git(info.root, ['update-ref', '-d', SANDBOX_REF_PREFIX + info.runId])
  }
  try { rmSync(info.dir, { recursive: true, force: true }) } catch { /* naechster Start raeumt auf */ }
  if (existsSync(info.root)) await git(info.root, ['worktree', 'prune'])
}

/** Verwerfen: Worktree weg, Projekt bleibt unveraendert. */
export async function discardSandbox(info: SandboxInfo): Promise<SandboxInfo> {
  if (info.state === 'applied' || info.state === 'discarded') return info
  await removeWorktree(info)
  return { ...info, state: 'discarded' }
}

/** 3-Wege-Zusammenfuehrung einer Datei. Ergebnis: 'ok' (uebernommen/schon gleich) oder 'conflict'. */
async function mergeOne(info: SandboxInfo & { after: string }, f: GitFileChange): Promise<'ok' | 'conflict'> {
  const target = inRoot(info.root, f.path)
  if (!target) return 'conflict'
  const baseB = f.kind === 'created' ? null : await gitBlob(info.root, info.base, f.path)
  const theirs = f.kind === 'deleted' ? null : await gitBlob(info.root, info.after, f.path)
  const ours = readOrNull(target)
  if (f.kind !== 'deleted' && theirs === null) return 'conflict'
  if (same(ours, theirs)) return 'ok' // steht schon so da
  if (same(ours, baseB)) {
    // Benutzer hat die Datei seit dem Start nicht angefasst: Sandkasten-Stand einfach uebernehmen
    if (theirs === null) rmSync(target, { force: true })
    else {
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, theirs)
    }
    return 'ok'
  }
  // Beide Seiten haben geaendert. Loeschen gegen Aendern, fehlende Datei und Binaerdateien: unveraendert lassen
  if (theirs === null || ours === null || isBinary(ours) || isBinary(theirs) || isBinary(baseB)) return 'conflict'
  const tmp = mkdtempSync(join(tmpdir(), 'forge-merge-'))
  try {
    const o = join(tmp, 'ours'), b = join(tmp, 'base'), t = join(tmp, 'theirs')
    writeFileSync(o, ours)
    writeFileSync(b, baseB ?? Buffer.alloc(0))
    writeFileSync(t, theirs)
    const r = await git(tmp, ['merge-file', '-L', 'dein Stand', '-L', 'vor dem Auftrag', '-L', 'Kopie', o, b, t])
    if (r.code < 0 || r.code > 127) return 'conflict'
    writeFileSync(target, readFileSync(o)) // merge-file schreibt das Ergebnis (ggf. mit Konfliktmarkern) in "ours"
    return r.code === 0 ? 'ok' : 'conflict'
  } finally {
    try { rmSync(tmp, { recursive: true, force: true }) } catch { /* harmlos */ }
  }
}

/**
 * Uebernehmen: Gesamt-Diff in den Arbeitsordner des Benutzers spielen (Index/Staging bleibt unberuehrt), dann Worktree entfernen.
 * conflicts = Dateien mit Konfliktmarkern bzw. unveraendert gelassene. Wirft deutsch, wenn nichts uebernommen werden kann.
 */
export async function applySandbox(info: SandboxInfo): Promise<SandboxInfo> {
  if (info.state === 'applied') return info
  if (info.state === 'discarded') throw new Error('Diese Kopie wurde schon verworfen.')
  // Welle 89: Übernehmen räumt die Kopie weg - darum zählt, was JETZT in ihr steht. Der Endstand wird vorher noch einmal gebildet:
  // so kommt auch an, was sich nach dem Laufende noch geändert hat (ein verschobener Befehl wurde fertig, der Benutzer hat in dem Ordner
  // nachgebessert, den der Hinweis im Chat nennt), und ein fehlender Endstand heißt nicht für immer „nichts übernommen“.
  // Gelingt der neue Schnappschuss nicht, gilt der bisherige Endstand.
  const cur = info.state === 'running' || existsSync(info.dir) ? await finishSandbox({ ...info, state: 'running' }) : info
  if (!cur.after) throw new Error('Der Endstand der Kopie fehlt (git war zu langsam oder nicht erreichbar). Nichts übernommen.')
  if (!existsSync(cur.root)) throw new Error(`Das Projekt ${cur.root} gibt es nicht mehr.`)
  const files = cur.files
  const conflicts: string[] = []
  if (files.length) {
    const diff = await git(cur.root, ['diff', '--binary', '--full-index', '--no-renames', cur.base, cur.after])
    if (diff.code !== 0) throw new Error('Gesamt-Diff ließ sich nicht bilden: ' + diff.stderr.trim().slice(0, 300))
    const tmp = mkdtempSync(join(tmpdir(), 'forge-patch-'))
    let clean = false
    try {
      const patch = join(tmp, 'sandkasten.patch')
      writeFileSync(patch, diff.stdout)
      if ((await git(cur.root, ['apply', '--check', patch])).code === 0) clean = (await git(cur.root, ['apply', patch])).code === 0
    } finally {
      try { rmSync(tmp, { recursive: true, force: true }) } catch { /* harmlos */ }
    }
    if (!clean) {
      const withAfter = { ...cur, after: cur.after }
      for (const f of files) if ((await mergeOne(withAfter, f)) === 'conflict') conflicts.push(f.path)
    }
  }
  await removeWorktree(cur)
  return { ...cur, state: 'applied', conflicts }
}

/** Vergleich einer Datei: Ausgangsstand -> Sandkasten (Text, gekuerzt). */
export async function sandboxFileCompare(info: SandboxInfo, path: string): Promise<{ before: string; after: string; kind: 'created' | 'modified'; exists: boolean; truncated: boolean }> {
  const f = info.files.find((x) => x.path === path)
  if (!f && info.state !== 'running') throw new Error('Diese Datei gehört nicht zur Kopie.')
  if (!inRoot(info.root, path)) throw new Error('Ungültiger Pfad.')
  const before = f?.kind === 'created' ? null : await gitBlob(info.root, info.base, path)
  let after: Buffer | null = null
  if (info.after) after = f?.kind === 'deleted' ? null : await gitBlob(info.root, info.after, path)
  else {
    const p = inRoot(info.dir, path)
    after = p ? readOrNull(p) : null
  }
  const text = (b: Buffer | null): { t: string; cut: boolean } => {
    if (!b) return { t: '', cut: false }
    if (isBinary(b)) return { t: '(Binärdatei – kein Textvergleich)', cut: false }
    return { t: b.subarray(0, COMPARE_MAX).toString('utf8'), cut: b.length > COMPARE_MAX }
  }
  const a = text(before), z = text(after)
  return { before: a.t, after: z.t, kind: before === null ? 'created' : 'modified', exists: after !== null, truncated: a.cut || z.cut }
}

/** Gitdir aus der .git-Datei eines Worktrees: "gitdir: <repo>/.git/worktrees/<name>" -> <repo>/.git (null = unbekannt). */
function commonDirOf(dir: string): string | null {
  try {
    const m = /^gitdir:\s*(.+)\s*$/m.exec(readFileSync(join(dir, '.git'), 'utf8'))
    if (!m) return null
    const gd = resolve(dir, m[1].trim())
    return dirname(dirname(gd))
  } catch {
    return null
  }
}

/**
 * Forge-Start: verwaiste Worktree-Ordner unter baseDir entfernen (keep = runIds, deren Sandkasten noch offen ist) und je
 * betroffenem Repo `git worktree prune`. roots = Repos bekannter Sandkaesten (auch dort wird geprunt). Gibt entfernte Ordner zurueck.
 */
export async function pruneSandboxes(baseDir: string, keep: ReadonlySet<string>, roots: Iterable<string> = []): Promise<string[]> {
  const removed: string[] = []
  const pruneIn = new Set<string>()
  for (const r of roots) if (r && existsSync(r)) pruneIn.add(r)
  let names: string[] = []
  try { names = readdirSync(baseDir) } catch { names = [] }
  for (const name of names) {
    if (keep.has(name)) continue
    const dir = join(baseDir, name)
    const common = commonDirOf(dir)
    if (common && existsSync(common)) {
      await git(common, ['worktree', 'remove', '--force', '--force', dir])
      pruneIn.add(common)
    }
    try {
      rmSync(dir, { recursive: true, force: true })
      removed.push(name)
    } catch { /* naechstes Mal */ }
  }
  for (const r of pruneIn) await git(r, ['worktree', 'prune'])
  return removed
}
