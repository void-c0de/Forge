// „Ordner -> Projekt“: zu welchem Projekt gehoert ein Arbeitsordner? Rein (ohne Node-Importe), damit Hauptprozess,
// Renderer und Tests dieselbe Regel nutzen. Gleiche Regel (Kopie) in mobile/src/lib/sessions.ts - ein Test prueft beide.
//
// Vergleich nach Pfad-STIL (wie pathStyleKey): Windows-Pfade (C:\..., \\Server) ohne Gross/Klein und mit beliebigen Trennern,
// Linux-Pfade exakt. Ein Ordner gehoert zu einem Projekt, wenn er der Projektordner selbst ist oder darin liegt (Unterordner).
// Liegen mehrere Projekte ineinander, gewinnt das innerste (laengster Pfad).

/** Vergleichsschluessel: Trenner "/", ohne Schluss-Trenner; Windows-Stil ohne Gross/Klein. */
export function projectPathKey(path: string): string {
  const win = /^[A-Za-z]:|\\/.test(path)
  const p = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return win ? p.toLowerCase() : p
}

/** Liegt cwd im Projektordner root (oder ist es root selbst)? */
export function insideProject(cwd: string, root: string): boolean {
  const c = projectPathKey(cwd)
  const r = projectPathKey(root)
  if (!c || !r) return false
  return c === r || c.startsWith(r.endsWith('/') ? r : r + '/')
}

/** Projektordner (in der Schreibweise der Liste), zu dem cwd gehoert - das innerste; null = keiner. */
export function projectRootFor(cwd: string, projects: readonly string[]): string | null {
  let best: string | null = null
  for (const p of projects) {
    if (typeof p !== 'string' || !p.trim() || !insideProject(cwd, p)) continue
    if (!best || projectPathKey(p).length > projectPathKey(best).length) best = p
  }
  return best
}

/** Was die Seitenleiste/App mit einem Chat macht: bei einem Projekt einordnen oder lose unter „Chats“ zeigen. */
export type ChatPlace = { kind: 'chats' } | { kind: 'project'; cwd: string }

/**
 * Ort eines Chats in der Liste. project (Session.project): '' = ausdruecklich ohne Projekt (lose), Pfad = ausdruecklich diesem
 * Projekt zugeordnet; fehlt es, gilt: „Kein Ordner“-Chats lose, sonst das Projekt, in dem der Ordner liegt, sonst der eigene
 * Ordner (wie bisher: jeder Ordner ist eine Projektgruppe).
 */
export function chatPlace(s: { cwd: string; noFolder?: boolean; project?: string }, projects: readonly string[]): ChatPlace {
  if (s.project === '') return { kind: 'chats' }
  if (s.project) return { kind: 'project', cwd: s.project }
  if (s.noFolder) return { kind: 'chats' }
  return { kind: 'project', cwd: projectRootFor(s.cwd, projects) ?? s.cwd }
}
