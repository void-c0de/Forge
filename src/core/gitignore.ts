// QoL @-Erwaehnung: kleiner .gitignore-Leser fuer die Dateivorschlaege im Eingabefeld (ohne git, ohne Abhaengigkeiten).
// Unterstuetzt: Kommentare, Leerzeilen, "!" (wieder aufnehmen), "/" am Ende (nur Ordner), "/" am Anfang oder in der Mitte
// (verankert am Ordner der .gitignore), "*", "?", "**", Zeichenklassen [abc]. Verschachtelte .gitignore-Dateien gelten fuer
// ihren Ordner. Wie bei git: ist ein Ordner ausgeschlossen, betritt die Suche ihn gar nicht (Unterregeln koennen ihn nicht
// zurueckholen).

export interface IgnoreRule {
  base: string // Ordner der .gitignore, relativ zum Projekt ('' = Wurzel), mit '/'
  re: RegExp
  negate: boolean
  dirOnly: boolean
}

/** Glob-Stueck in einen regulaeren Ausdruck (ohne Anker). */
function globToRe(glob: string): string {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // "**/" = beliebig viele Ordner (auch keiner), "/**" am Ende = alles darin, sonst wie "*" ueber Ordnergrenzen
        if (glob[i + 2] === '/') { out += '(?:.*/)?'; i += 2 } else { out += '.*'; i += 1 }
      } else out += '[^/]*'
    } else if (c === '?') out += '[^/]'
    else if (c === '[') {
      const end = glob.indexOf(']', i + 1)
      if (end < 0) { out += '\\['; continue }
      let cls = glob.slice(i + 1, end).replace(/\\/g, '\\\\')
      if (cls.startsWith('!')) cls = '^' + cls.slice(1)
      out += `[${cls}]`
      i = end
    } else if (c === '\\' && i + 1 < glob.length) { out += glob[i + 1].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'); i++ }
    else out += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  }
  return out
}

/** Zeilen einer .gitignore (im Ordner base) in Regeln uebersetzen. */
export function parseGitignore(text: string, base = ''): IgnoreRule[] {
  const rules: IgnoreRule[] = []
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/(?<!\\)\s+$/, '')
    if (!line || line.startsWith('#')) continue
    let negate = false
    if (line.startsWith('!')) { negate = true; line = line.slice(1) } else if (line.startsWith('\\!') || line.startsWith('\\#')) line = line.slice(1)
    let dirOnly = false
    if (line.endsWith('/')) { dirOnly = true; line = line.replace(/\/+$/, '') }
    if (!line) continue
    const anchored = line.includes('/')
    line = line.replace(/^\//, '')
    const body = globToRe(line)
    const re = new RegExp(anchored ? `^${body}$` : `^(?:.*/)?${body}$`)
    rules.push({ base: base.replace(/\/+$/, ''), re, negate, dirOnly })
  }
  return rules
}

/**
 * Ist der Pfad (relativ zum Projekt, mit '/') ausgeschlossen? Spaetere Regeln gewinnen (wie bei git). Regeln eines
 * Unterordners gelten nur fuer Pfade darin.
 */
export function isIgnored(rules: readonly IgnoreRule[], relPath: string, isDir: boolean): boolean {
  let ignored = false
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue
    let p = relPath
    if (r.base) {
      if (!relPath.startsWith(r.base + '/')) continue
      p = relPath.slice(r.base.length + 1)
    }
    if (r.re.test(p)) ignored = !r.negate
  }
  return ignored
}
