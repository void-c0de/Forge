// Welle 43: Lesendes Git-Arbeitsbaum-Bewusstsein ohne Shell-Aufruf.
// 1) gitWorkingTreeNote: 1-Zeilen-Zusammenfassung uncommitteter Dateien für den runContext (ändert nie den Systemprompt).
// 2) readGitDiff: git diff für eine Datei oder das Projekt über read_file(git_diff=true) – funktioniert auch im Plan- und Manuell-Modus.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { git, repoRoot } from './checkpoint'

const MAX_DIFF_CHARS = 11_000

/**
 * Nur lesen heisst hier auch: keine Programme starten, die der gelesene Ordner in seiner .git/config nennt (Hooks, externe
 * Vergleicher; fsmonitor schaltet git() selbst ab) - ein ausgepacktes ZIP kann so etwas mitbringen - und nichts in seinen Index schreiben.
 */
const leseGit = (cwd: string, args: string[], timeoutMs: number): ReturnType<typeof git> =>
  git(cwd, ['-c', `core.hooksPath=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`, ...args], { timeoutMs, env: { GIT_OPTIONAL_LOCKS: '0' } })
const DIFF = ['diff', '--no-ext-diff', '--no-textconv']
/** Filter-Programme (filter.x.clean/process) laufen auch bei diff und status; in fremden Ordnern verzichtet Forge dann auf den Diff. */
const nenntFilter = async (cwd: string): Promise<boolean> => (await git(cwd, ['config', '--local', '--includes', '--get-regexp', '^filter\\.'], { timeoutMs: 1500 })).stdout.trim() !== ''

/** Kurze Zeile über uncommittete Änderungen im Repo; '' = kein Repo oder Arbeitsbaum sauber. */
export async function gitWorkingTreeNote(cwd: string): Promise<string> {
  const root = await repoRoot(cwd)
  if (!root) return ''
  const st = await leseGit(cwd, ['status', '--porcelain', '-unormal'], 1500)
  if (st.code !== 0 || !st.stdout.trim()) return ''
  const files: string[] = []
  for (const raw of st.stdout.split(/\r?\n/)) {
    if (raw.length < 4) continue
    const code = raw.slice(0, 2)
    const p = raw.slice(3).trim().replace(/^"(.*)"$/, '$1')
    if (!p || p.startsWith('.forge/')) continue
    files.push(code === '??' ? `${p} (?)` : p)
  }
  if (!files.length) return ''
  const shown = files.slice(0, 8).join(', ')
  const more = files.length > 8 ? `, +${files.length - 8} weitere` : ''
  return `Git-Arbeitsbaum (uncommittet): ${files.length} geänderte/neue Datei${files.length === 1 ? '' : 'en'} (${shown}${more}) – Diff direkt lesbar per read_file mit git_diff=true.`
}

/** Liest den aktuellen git-Diff (gegen HEAD, sonst Index) für eine Datei oder das gesamte Projekt (relPath === '' oder '.'). */
export async function readGitDiff(cwd: string, relPath: string, o: { fremd?: boolean } = {}): Promise<{ ok: boolean; output: string }> {
  const root = await repoRoot(cwd)
  if (!root) return { ok: false, output: 'Kein Git-Repository in diesem Projektordner.' }
  if (o.fremd && (await nenntFilter(cwd))) return { ok: false, output: 'Dieser Ordner ist nur zum Lesen da, und seine Git-Einstellungen würden dabei eigene Programme starten – darum liest Forge dort keinen Git-Diff. Die Dateien selbst liest read_file ohne git_diff.' }
  const target = relPath && relPath !== '.' ? ['--', `:(literal)${relPath}`] : []
  let r = await leseGit(cwd, [...DIFF, 'HEAD', ...target], 5000)
  if (r.code !== 0) {
    // Repo ohne ersten Commit (HEAD existiert noch nicht) -> ungestagter + gestagter Diff
    const u = await leseGit(cwd, [...DIFF, ...target], 5000)
    const s = await leseGit(cwd, [...DIFF, '--cached', ...target], 5000)
    r = { code: 0, stdout: [s.stdout, u.stdout].filter(Boolean).join('\n'), stderr: '' }
  }
  const st = await leseGit(cwd, ['status', '--short', ...target], 3000)
  const stTrim = st.code === 0 ? st.stdout.trim() : ''
  const statusBlock = stTrim ? `Status:\n${stTrim}\n\n` : ''
  let diffText = r.stdout.trim()
  // Einzelne neue unversionierte Datei (??): Inhalt direkt als +-Zeilen darstellen
  if (!diffText && relPath && relPath !== '.' && stTrim.startsWith('??')) {
    try {
      const content = await readFile(join(cwd, relPath), 'utf8')
      if (!content.includes('\0')) {
        const plusLines = content
          .replace(/\r\n/g, '\n')
          .replace(/\n$/, '')
          .split('\n')
          .map((l) => `+${l}`)
          .join('\n')
        diffText = `--- /dev/null (unversioniert)\n+++ b/${relPath.replace(/\\/g, '/')}\n${plusLines}`
      }
    } catch {
      /* falls inzwischen gelöscht: nur Status zeigen */
    }
  }
  if (!diffText && !statusBlock) {
    return { ok: true, output: relPath && relPath !== '.' ? `${relPath}: keine uncommitteten Änderungen gegenüber HEAD.` : 'Arbeitsbaum sauber (keine uncommitteten Änderungen gegenüber HEAD).' }
  }
  const full = `${statusBlock}${diffText || '(nur unversionierte/umbenannte Dateien ohne Text-Diff)'}`
  const clipped = full.length > MAX_DIFF_CHARS ? `${full.slice(0, MAX_DIFF_CHARS)}\n… (Diff gekürzt auf ${MAX_DIFF_CHARS} Zeichen)` : full
  return { ok: true, output: clipped }
}
