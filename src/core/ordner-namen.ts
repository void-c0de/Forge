// Namen der Projektordner (rein, ohne Node - auch die Oberflaeche nutzt sie).
import type { FolderInfo, ProjectFolder } from './types'

/** Letzter Teil eines Pfads - fuer beide Schreibweisen. */
export function ordnerName(path: string): string {
  const p = path.replace(/[\\/]+$/, '')
  return p.split(/[\\/]/).pop() || p || path
}

/** Eindeutige, im Hauptordner nicht schon vergebene Namen: "src", "src-2" … (Reihenfolge = Projekt). taken = Eintraege des Hauptordners. */
export function mitNamen(folders: readonly ProjectFolder[], taken: (name: string) => boolean = () => false, platform?: string): FolderInfo[] {
  const win = platform ? platform === 'win32' : folders.some((f) => /^[A-Za-z]:|^\\\\/.test(f.path))
  const key = (n: string): string => (win ? n.toLowerCase() : n)
  const used = new Set<string>()
  return folders.map((f, i) => {
    const base = ordnerName(f.path).replace(/[:"<>|?*]/g, '') || 'ordner'
    let name = base
    for (let n = 2; used.has(key(name)) || (i > 0 && taken(name)); n++) name = `${base}-${n}`
    used.add(key(name))
    return i === 0 ? { name, path: f.path, access: 'aendern', main: true } : { name, path: f.path, access: f.access === 'aendern' ? 'aendern' : 'lesen' }
  })
}

/** Angabe fuers Modell und Vergleich (PromptState.folders): je weiterem Ordner eine Zeile "name<TAB>pfad<TAB>recht"; '' = nur der Hauptordner. */
export function ordnerStand(folders: readonly FolderInfo[]): string {
  return folders.filter((f) => !f.main).map((f) => `${f.name}\t${f.path}\t${f.access}`).join('\n')
}

export const recht = (a: string): string => (a === 'aendern' ? 'darf geändert werden' : 'nur lesen')
export const zeilen = (s: string): string[][] => s.split('\n').filter(Boolean).map((l) => l.split('\t'))

/** Was sich an den Ordnern geaendert hat, als kurze Angaben fuer "[Harness] Neu: …". */
export function ordnerNeuigkeiten(vorher: string, jetzt: string): string[] {
  const a = zeilen(vorher)
  const b = zeilen(jetzt)
  const out: string[] = []
  for (const [n, p, r] of b) {
    const old = a.find((x) => x[1] === p)
    if (!old) out.push(`der Ordner „${n}“ gehört jetzt dazu: ${p} (${recht(r!)}), Pfade darin als ${n}/…`)
    else if (old[0] !== n || old[2] !== r) out.push(`der Ordner „${n}“ (${p}): ${recht(r!)}`)
  }
  for (const [n, p] of a) if (!b.some((x) => x[1] === p)) out.push(`der Ordner „${n}“ (${p}) gehört nicht mehr dazu`)
  return out
}
