// Welle 75, kleine Funde ohne Electron: was als „Quelle“ einer Notiz gilt, Adressen mit ? und # am Handy. Erfundene Projekte.
import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { findeQuelle, imProjekt, type Umfeld } from '../src/main/preview-quelle'

const projekt = (d: Record<string, string>, unter = ''): string => { const p = join(mkdtempSync(join(tmpdir(), 'forge-kf-')), unter); for (const [n, t] of Object.entries(d)) { mkdirSync(dirname(join(p, n)), { recursive: true }); writeFileSync(join(p, n), t) } return p }
const umfeld = (p: string): Umfeld => ({ ordner: [p], lesbar: (a) => (a.startsWith(p) ? a : null), ziel: { art: 'server', url: 'http://localhost:5173/', label: '' }, seitenDatei: () => null, hole: async () => null })

describe('Quelle einer Notiz', () => {
  const GEHEIMES = ['.env', '.env.local', '.git/config', '.git/hooks/pre-commit', 'schluessel.pem', 'id_rsa', 'src/.versteckt.js', '.vscode/x.js', '.git/x.html', 'daten.sqlite', 'package-lock.json', 'forge.json', 'LIZENZ']
  it('nur Dateien, aus denen eine Seite werden kann: nichts Verstecktes, keine Schlüssel, keine Daten - auch nicht mit ganzem Pfad', () => {
    const p = projekt(Object.fromEntries(GEHEIMES.map((n) => [n, 'eins\n'])))
    for (const x of GEHEIMES) { expect(imProjekt(umfeld(p), x), x).toBeNull(); expect(imProjekt(umfeld(p), join(p, x)), x).toBeNull(); expect(imProjekt(umfeld(p), `file://${join(p, x)}`), x).toBeNull() }
  })
  it('Bausteine, Vorlagen und Seiten gelten weiter; der Projektordner selbst darf versteckt liegen', () => {
    const gut = ['index.html', 'src/App.tsx', 'src/Karte.vue', 'src/App.svelte', 'seiten/start.astro', 'vorlagen/start.blade.php', 'vorlagen/start.html.erb', 'vorlagen/start.html.heex', 'texte/eins.mdx', '.vitepress/theme/Layout.vue']
    const p = projekt(Object.fromEntries(gut.map((n) => [n, 'eins\n'])), '.arbeit/laden')
    for (const x of gut) expect(imProjekt(umfeld(p), x), x).toBe(join(p, x))
  })
  it('nennt die Seite eine Datei wie .env, greift die Suche in den Seiten selbst', async () => {
    const p = projekt({ '.env': 'GEHEIM=1\n', 'index.html': '<html>\n<body>\n<p>Ein erfundener Satz</p>' })
    expect(await findeQuelle(umfeld(p), { t: 'Ein erfundener Satz', tag: 'P', ort: '/', info: { text: 'Ein erfundener Satz', quelle: { datei: '.env', zeile: 1 } } })).toEqual({ datei: join(p, 'index.html'), zeile: 3, sicher: true })
  })
  it.skipIf(process.platform === 'win32')('eine Verknüpfung zählt mit ihrem Ziel', () => {
    const p = projekt({ '.env': 'GEHEIM=1\n' })
    symlinkSync(join(p, '.env'), join(p, 'App.tsx'))
    expect(imProjekt({ ...umfeld(p), lesbar: (a) => (a === join(p, 'App.tsx') ? join(p, '.env') : null) }, 'App.tsx')).toBeNull()
  })
})
