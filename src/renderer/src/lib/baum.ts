// Dateibaum: reine Rechenregeln (ohne React/DOM). Pfade wie angezeigt: im Hauptordner "src/a.ts", in weiteren Ordnern "name/a.css".
import type { FolderInfo } from '../../../core/types'
import type { TreeSearch } from '../../../core/ordner-types'

/** Anzeige-Pfad einer Stelle: Hauptordner ohne Namen, sonst "name/…". */
export function zeigePfad(f: FolderInfo, rel: string): string {
  return f.main ? rel || '.' : rel ? `${f.name}/${rel}` : f.name
}
/** Pfad, wie ihn das Modell geschrieben hat („../design-system/x.css“, „C:\\Projekte\\…“), so zeigen wie im Baum: „design-system/x.css“. */
export function kurzPfad(folders: readonly FolderInfo[], path: string): string {
  if (!/^(?:\.\.[\\/]|\/|\\\\|[A-Za-z]:[\\/])/.test(path)) return path
  let voll = path.replace(/\\/g, '/')
  if (voll.startsWith('../')) {
    const teile = (folders.find((f) => f.main)?.path ?? '').replace(/\\/g, '/').replace(/\/+$/, '').split('/')
    while (voll.startsWith('../') && teile.length > 1) { teile.pop(); voll = voll.slice(3) }
    voll = `${teile.join('/')}/${voll}`
  }
  const o = stelleVon(folders, voll)
  return o ? zeigePfad(folders[o.i]!, o.rel) : path
}
export function vollPfad(f: FolderInfo, rel: string): string {
  const win = /^[A-Za-z]:|^\\\\/.test(f.path)
  const root = f.path.replace(/[\\/]+$/, '')
  return rel ? `${root}${win ? '\\' : '/'}${win ? rel.replace(/\//g, '\\') : rel}` : f.path
}
/** Umkehrung: Ordner-Nummer und Pfad darin zu einem angezeigten, relativen oder absoluten Pfad; null = in keinem Ordner. */
export function stelleVon(folders: readonly FolderInfo[], path: string): { i: number; rel: string } | null {
  const p = path.replace(/\\/g, '/').replace(/^\.\//, '')
  const win = folders.some((f) => /^[A-Za-z]:|^\\\\/.test(f.path))
  const k = (s: string): string => (win ? s.toLowerCase() : s)
  if (/^[A-Za-z]:\/|^\//.test(p)) {
    let best: { i: number; rel: string; n: number } | null = null
    folders.forEach((f, i) => {
      const r = f.path.replace(/\\/g, '/').replace(/\/+$/, '')
      if (k(p) === k(r) || k(p).startsWith(k(r) + '/')) { if (!best || r.length > best.n) best = { i, rel: p.slice(r.length + 1), n: r.length } }
    })
    return best ? { i: (best as { i: number }).i, rel: (best as { rel: string }).rel } : null
  }
  if (p.startsWith('../') || p === '..') return null
  const first = p.split('/')[0]!
  const i = folders.findIndex((f, n) => n > 0 && k(f.name) === k(first))
  if (i > 0) return { i, rel: p.slice(first.length + 1) }
  return folders.length ? { i: 0, rel: p === '.' ? '' : p } : null
}
/** Alle Ordner ueber einem Pfad, von oben: "a/b/c.ts" -> ["a", "a/b"]. */
export function eltern(rel: string): string[] {
  const a = rel.split('/')
  return a.slice(0, -1).map((_, i) => a.slice(0, i + 1).join('/'))
}
/** Liegt etwas davon in diesem Ordner? dir '' = Wurzel des Ordners. */
export function enthaelt(paths: Iterable<string>, f: FolderInfo, dir: string, folders: readonly FolderInfo[]): boolean {
  const vor = dir ? `${zeigePfad(f, dir)}/` : f.main ? '' : `${f.name}/`
  for (const p of paths) {
    if (!vor) { const z = stelleVon(folders, p); if (z && folders[z.i] === f) return true } else if (p.startsWith(vor)) return true
  }
  return false
}

export interface SuchKnoten { dirs: Map<string, SuchKnoten>; files: string[] }
/** Treffer eines Ordners als Baum (Reihenfolge der Treffer bleibt). */
export function suchBaum(hits: TreeSearch['hits'], folder: number): SuchKnoten {
  const root: SuchKnoten = { dirs: new Map(), files: [] }
  for (const h of hits) {
    if (h.folder !== folder) continue
    let n = root
    for (const x of h.path.split('/').slice(0, -1)) {
      let d = n.dirs.get(x)
      if (!d) n.dirs.set(x, (d = { dirs: new Map(), files: [] }))
      n = d
    }
    n.files.push(h.path)
  }
  return root
}
/** Name in drei Teile: vor, Treffer, nach dem Suchwort (Gross/Klein egal). */
export function trefferTeile(name: string, q: string): [string, string, string] {
  const i = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1
  return i < 0 ? [name, '', ''] : [name.slice(0, i), name.slice(i, i + q.length), name.slice(i + q.length)]
}
/** Text einer @-Erwaehnung; mit Leerzeichen im Pfad in Anfuehrungszeichen (eine Erwaehnung endet am ersten Leerzeichen). */
export function erwaehnung(path: string): string {
  return /\s/.test(path) ? `„${path}“` : `@${path}`
}
