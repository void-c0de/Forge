// Welle 88 (Schritt 1 des Fahrplans, Teil a): der feste Prompt-Anfang (Systemprompt + Werkzeug-Liste) als Datei. Jede Änderung daran hieße
// für jeden alten Chat einmal alles neu einlesen - deshalb fällt hier schon ein einziges Zeichen auf.
// Die Plattform wird ausdrücklich nachgestellt (nie die des Rechners, auf dem der Test läuft): process.platform und „gibt es bash?“ werden
// gesetzt, danach die Werkzeug-Liste frisch geladen (die Beschreibung von run_command entsteht beim Laden). Nur erfundene Ordner.
import { vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export interface Fall { name: string; platform: 'win32' | 'linux' | 'darwin'; bash: boolean; cwd: string }
/** Windows, Linux mit und ohne bash, macOS - erfundene Projektordner in der Schreibweise der jeweiligen Plattform. */
export const FAELLE: Fall[] = [
  { name: 'win32', platform: 'win32', bash: false, cwd: 'C:\\Projekte\\beispiel' },
  { name: 'linux-bash', platform: 'linux', bash: true, cwd: '/home/user/projekt' },
  { name: 'linux-sh', platform: 'linux', bash: false, cwd: '/home/user/projekt' },
  { name: 'darwin-bash', platform: 'darwin', bash: true, cwd: '/Users/user/projekt' }
]
export const ORDNER = resolve(import.meta.dirname, 'fixtures', 'prompt-oberflaeche')
const BASH = ['/bin/bash', '/usr/bin/bash', '/usr/local/bin/bash']

export interface Oberflaeche { system: string; systemKnapp: string; tools: string }

/** Prompt-Anfang für eine nachgestellte Plattform. Danach ist process.platform wieder echt. */
export async function oberflaeche(f: Fall, aendere?: (tools: { function: { description: string } }[]) => void): Promise<Oberflaeche> {
  const echt = Object.getOwnPropertyDescriptor(process, 'platform')!
  vi.resetModules()
  vi.doMock('node:fs', async (original) => {
    const fs = await original<typeof import('node:fs')>()
    return { ...fs, existsSync: (p: import('node:fs').PathLike) => (typeof p === 'string' && BASH.includes(p) ? f.bash : fs.existsSync(p)) }
  })
  Object.defineProperty(process, 'platform', { value: f.platform, configurable: true })
  try {
    const { ALL_TOOLS, toOpenAiTools } = await import('@core/tools/registry')
    const { buildSystemPrompt } = await import('@core/prompts/system')
    const liste = structuredClone(toOpenAiTools(ALL_TOOLS)) as { function: { description: string } }[]
    aendere?.(liste)
    return {
      // alle Zusatzzeilen an (Etappen, Stil, Titel-Regel) mit Prüfbefehl - und die knappste Fassung ohne Prüfbefehl
      system: buildSystemPrompt(f.cwd, 'npm test', '', '', { stages: true, modelTitle: true }),
      systemKnapp: buildSystemPrompt(f.cwd, null, '', '', { directStyle: false }),
      // eingerückt gespeichert (lesbare Unterschiede); eindeutig umkehrbar, also genauso streng wie die gesendete Fassung
      tools: JSON.stringify(liste, null, 2) + '\n'
    }
  } finally {
    Object.defineProperty(process, 'platform', echt)
    vi.doUnmock('node:fs')
    vi.resetModules()
  }
}

export const DATEIEN = (f: Fall): Record<keyof Oberflaeche, string> => ({
  system: join(ORDNER, `${f.name}.system.txt`), systemKnapp: join(ORDNER, `${f.name}.system-knapp.txt`), tools: join(ORDNER, `${f.name}.tools.json`)
})

/** Erste Abweichung (Byte-Stelle) oder null = Byte für Byte gleich. Kein Angleichen von Zeilenenden: ein CRLF wäre eine echte Änderung. */
export function ersteAbweichung(ist: Buffer, soll: Buffer): number | null {
  if (ist.equals(soll)) return null
  const n = Math.min(ist.length, soll.length)
  for (let i = 0; i < n; i++) if (ist[i] !== soll[i]) return i
  return n
}

/** Vergleich gegen die Dateien; null = gleich, sonst ein Satz mit Datei und Stelle. */
export function vergleiche(f: Fall, o: Oberflaeche): string | null {
  for (const [teil, datei] of Object.entries(DATEIEN(f)) as [keyof Oberflaeche, string][]) {
    if (!existsSync(datei)) return `${datei} fehlt - mit UPDATE_PROMPT=1 erzeugen`
    const ist = Buffer.from(o[teil], 'utf8')
    const stelle = ersteAbweichung(ist, readFileSync(datei))
    if (stelle !== null) return `${teil} (${f.name}) weicht ab Byte ${stelle} ab: „${ist.subarray(Math.max(0, stelle - 30), stelle + 30).toString('utf8')}“`
  }
  return null
}

export function schreibe(f: Fall, o: Oberflaeche): void {
  mkdirSync(ORDNER, { recursive: true })
  for (const [teil, datei] of Object.entries(DATEIEN(f)) as [keyof Oberflaeche, string][]) writeFileSync(datei, Buffer.from(o[teil], 'utf8'))
}
