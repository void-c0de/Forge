// Welle 18b: Schleifen-Bremse in der App - Anzeige "N× derselbe Befehl (rot)" und Knopf "Anders versuchen".
// Kopie des Anzeige-Teils von src/core/review/loop-brake.ts (keine Laufzeit-Abhaengigkeit zum Desktop-Code). Bei Aenderungen dort
// hier nachziehen - test/welle18b-ui.test.tsx vergleicht beide.

/** Nutzer-Text des Knopfs "Anders versuchen" (wie am PC; der Agent erkennt ihn und haengt den Hinweis auf einen anderen Ansatz an). */
export const LOOP_RETRY_TEXT = 'Weiter – anders versuchen'
/** "Fast gleich": Trigramm-Aehnlichkeit (Dice) ueber dieser Schwelle. */
export const LOOP_SIMILARITY = 0.8
/** Ab so vielen aufeinanderfolgenden gleichen roten Schritten zusammenfassen. */
export const LOOP_GROUP_MIN = 2

export function normLoopText(t: string, max = 2000): string {
  return t
    .toLowerCase()
    .replace(/\b0x[0-9a-f]+\b/g, '#')
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}\b/g, '#')
    .replace(/\d+(?:[.,]\d+)*/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

export function stripHeredocs(cmd: string): string {
  return cmd.replace(/(?<!<)<<-?[ \t]*(['"]?)([A-Za-z_][\w]*)\1([^\n]*)(?:\n(?:[\s\S]*?\n)?[ \t]*\2[ \t]*(?=\n|$)|\n[\s\S]*$)/g, (_m, _q, tag: string, rest: string) => `<<${tag}${rest}`)
}

export function normLoopPath(p: string): string {
  return p.trim().replace(/^['"]+|['"]+$/g, '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1')
}

function grams(s: string): Set<string> {
  const p = ` ${s} `
  const g = new Set<string>()
  for (let i = 0; i + 3 <= p.length; i++) g.add(p.slice(i, i + 3))
  return g
}
export function textSimilarity(a: string, b: string): number {
  if (a === b) return 1
  if (!a || !b) return 0
  const A = grams(a)
  const B = grams(b)
  let n = 0
  for (const x of A) if (B.has(x)) n++
  return (2 * n) / (A.size + B.size)
}

function shellSegments(cmd: string): string[] {
  const segs: string[] = []
  let cur = ''
  let q: string | null = null
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]
    if (q) { cur += ch; if (ch === q) q = null; continue }
    if (ch === "'" || ch === '"') { q = ch; cur += ch; continue }
    if (ch === '\n' || ch === ';' || ch === '|' || (ch === '&' && cmd[i + 1] === '&')) {
      segs.push(cur)
      cur = ''
      if ((ch === '&' || ch === '|') && cmd[i + 1] === ch) i++
      continue
    }
    cur += ch
  }
  segs.push(cur)
  return segs.map((s) => s.trim()).filter(Boolean)
}

function shellTokens(seg: string): string[] {
  const out: string[] = []
  let cur = ''
  let q: string | null = null
  let quoted = false
  for (const ch of seg) {
    if (q) { if (ch === q) q = null; else cur += ch; continue }
    if (ch === "'" || ch === '"') { q = ch; quoted = true; continue }
    if (/\s/.test(ch)) { if (cur || quoted) out.push(cur); cur = ''; quoted = false; continue }
    cur += ch
  }
  if (cur || quoted) out.push(cur)
  return out
}

const WRAPPERS = new Set(['sudo', 'env', 'time', 'nice', 'nohup', 'timeout', 'command', 'exec', 'stdbuf'])
const SUBCOMMANDS = new Set(['git', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'cargo', 'go', 'dotnet', 'docker', 'kubectl', 'pip', 'pip3', 'make', 'cmake', 'ctest', 'poetry', 'uv'])
const IN_PLACE = new Set(['sed', 'perl', 'ruby'])
const SKIP_PROGS = new Set(['cd', 'pushd', 'popd', 'set', 'export', 'unset', 'source', '.', 'true', ':'])
const FILE_RE = /^(?![a-z][\w+.-]*:\/\/)[^\s=]*[\w)\]]\.[A-Za-z][A-Za-z0-9]{0,7}$/

function baseName(t: string): string {
  const s = t.replace(/\\/g, '/')
  return s.slice(s.lastIndexOf('/') + 1).toLowerCase()
}

function progIndex(toks: string[]): number {
  let i = 0
  while (i < toks.length) {
    if (/^[A-Za-z_]\w*=/.test(toks[i])) { i++; continue }
    if (WRAPPERS.has(baseName(toks[i]))) {
      i++
      while (i < toks.length && (toks[i].startsWith('-') || /^\d+[smhd]?$/.test(toks[i]))) i++
      continue
    }
    return i
  }
  return -1
}

function splitArgs(args: string[]): { redirects: string[]; plain: string[] } {
  const redirects: string[] = []
  const plain: string[] = []
  for (let k = 0; k < args.length; k++) {
    const t = args[k]
    const m = /^(\d?)(>>|>\||>|<<<|<<|<)(.*)$/.exec(t)
    if (m) {
      const op = m[2]
      const target = m[3] || (op.startsWith('<<') ? '' : (args[++k] ?? ''))
      if (op.startsWith('>') && (!m[1] || m[1] === '1') && target && !target.startsWith('&') && !target.startsWith('/dev/')) redirects.push(target)
      continue
    }
    if (!t.startsWith('-') && !t.startsWith('&')) plain.push(t)
  }
  return { redirects, plain }
}

function programSegments(cmd: string): { prog: string; args: string[] }[] {
  const out: { prog: string; args: string[] }[] = []
  for (const seg of shellSegments(stripHeredocs(cmd))) {
    const toks = shellTokens(seg)
    const i = progIndex(toks)
    if (i < 0) continue
    const prog = baseName(toks[i])
    if (SKIP_PROGS.has(prog)) continue
    out.push({ prog, args: toks.slice(i + 1) })
  }
  return out
}

export function commandHead(cmd: string): string {
  const first = programSegments(cmd)[0]
  if (!first) return ''
  const next = first.args[0] ?? ''
  if (SUBCOMMANDS.has(first.prog) && /^[a-z][\w:-]*$/.test(next)) return `${first.prog} ${next}`
  if (IN_PLACE.has(first.prog) && /^-\w*i/.test(next)) return `${first.prog} -i`
  return first.prog
}

export function commandTarget(cmd: string): string {
  const first = programSegments(cmd)[0]
  if (!first) return ''
  const { redirects, plain } = splitArgs(first.args)
  return redirects[0] ?? plain.find((t) => FILE_RE.test(t)) ?? ''
}

export interface CallSig { name: string; head: string; target: string; text: string }

const EXEC_TOOLS = new Set(['run_command', 'run_background'])

export function loopCommandOf(name: string, args: Record<string, unknown> = {}): string {
  const raw = EXEC_TOOLS.has(name) ? args.command : name === 'verify' ? args.target : undefined
  return typeof raw === 'string' ? raw.trim() : ''
}

function argsText(args: Record<string, unknown>): string {
  return Object.keys(args).sort().map((k) => {
    const v = args[k]
    const s = typeof v === 'string' ? v : (JSON.stringify(v) ?? '')
    return `${k}=${s.length > 400 ? s.slice(0, 400) : s}`
  }).join(' ')
}

export function callSignature(name: string, args: Record<string, unknown> = {}, pathKey: (p: string) => string = normLoopPath): CallSig {
  const cmd = loopCommandOf(name, args)
  if (cmd) {
    const c = stripHeredocs(cmd)
    const t = commandTarget(c)
    return { name, head: commandHead(c), target: t ? pathKey(t) : '', text: normLoopText(`${name} ${c}`) }
  }
  const p = args.path ?? args.file ?? args.url ?? args.id
  return { name, head: name, target: typeof p === 'string' && p.trim() ? pathKey(p) : '', text: normLoopText(`${name} ${argsText(args)}`) }
}

export function similarCall(a: CallSig, b: CallSig): boolean {
  if (a.name !== b.name) return false
  if (a.head && a.head === b.head && a.target && a.target === b.target) return true
  return textSimilarity(a.text, b.text) > LOOP_SIMILARITY
}

/** Welle 20: "wirklich derselbe Aufruf" - gleiches Tool, gleicher Text, nur Leerraum vereinheitlicht (wie am PC). */
export function exactCallKey(name: string, args: Record<string, unknown> = {}): string {
  const ws = (t: string): string => t.replace(/\s+/g, ' ').trim()
  const cmd = loopCommandOf(name, args)
  if (cmd) return `${name}\u0000${ws(cmd)}`
  return `${name}\u0000${Object.keys(args).sort().map((k) => {
    const v = args[k]
    return `${k}=${ws(typeof v === 'string' ? v : (JSON.stringify(v) ?? ''))}`
  }).join('\u0001')}`
}

export interface CallRun<T> { calls: T[]; repeated: boolean }

/** Aufeinanderfolgende rote, wirklich identische Aufrufe zu einem Eintrag zusammenfassen (ab min), sonst einzeln - wie am PC. */
export function groupRepeatedCalls<T extends { name: string; arguments?: Record<string, unknown> }>(calls: readonly T[], isRed: (c: T) => boolean, min = LOOP_GROUP_MIN): CallRun<T>[] {
  const out: CallRun<T>[] = []
  let cur: { calls: T[]; key: string } | null = null
  const flush = (): void => {
    if (!cur) return
    if (cur.calls.length >= min) out.push({ calls: cur.calls, repeated: true })
    else for (const c of cur.calls) out.push({ calls: [c], repeated: false })
    cur = null
  }
  for (const c of calls) {
    if (!isRed(c)) { flush(); out.push({ calls: [c], repeated: false }); continue }
    const key = exactCallKey(c.name, c.arguments ?? {})
    if (cur && cur.key === key) { cur.calls.push(c); continue }
    flush()
    cur = { calls: [c], key }
  }
  flush()
  return out
}

/** Kopfzeile eines zusammengefassten Eintrags, z. B. "6× derselbe Befehl (rot)". */
export function repeatLabel(n: number, name: string): string {
  return `${n}× derselbe ${EXEC_TOOLS.has(name) || name === 'verify' ? 'Befehl' : 'Schritt'} (rot)`
}
