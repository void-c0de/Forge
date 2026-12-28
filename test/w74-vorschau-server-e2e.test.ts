// Echter Entwicklungsserver (Vite) in der echten App: das Modell startet ihn, die Vorschau kommt von selbst, eine Notiz kennt Datei und Zeile,
// nach der Aenderung laedt die Seite sich selbst nach (ohne ganz neu zu laden), die Marke bleibt. React 19 laeuft mit den Paketen, die
// Forge selbst zum Bauen benutzt. Weitere Baukaesten (React 18, Vue, Svelte 4 und 5) gehen mit FORGE_SEITEN=<Ordner>: darin je ein Ordner
// mit fertig installiertem Projekt (react18, react19, react19neu, vue3, svelte4, svelte5), Aufbau wie unten. Linux: xvfb-run -a npx vitest run <diese Datei>.
import { describe, expect, it } from 'vitest'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { anzeige, ende, freierPort, root, ruf, starteProbe, texteVon } from './vorschau-e2e-hilfe'

const APP = `import { useState } from 'react'
import { Karte } from './Karte.jsx'

export default function App() {
  const [n, setN] = useState(0)
  return (
    <main>
      <h1>Probe-Seite</h1>
      <button className="zaehler" onClick={() => setN(n + 1)}>Geklickt: {n}</button>
      <Karte titel="Erste Karte">
        <p className="satz">Ein Satz aus der App.</p>
      </Karte>
    </main>
  )
}
`
const EIGENES: Record<string, string> = {
  'package.json': '{"name":"probe","private":true,"type":"module"}',
  'index.html': '<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Probe</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>',
  'vite.config.js': `import { defineConfig } from 'vite'\nimport react from '@vitejs/plugin-react'\nexport default defineConfig({ plugins: [react()], cacheDir: './.zwischen' })\n`,
  'src/main.jsx': `import { createRoot } from 'react-dom/client'\nimport App from './App.jsx'\ncreateRoot(document.getElementById('root')).render(<App />)\n`,
  'src/Karte.jsx': `export function Karte({ titel, children }) {\n  return <section className="karte"><h2>{titel}</h2><div>{children}</div></section>\n}\n`,
  'src/App.jsx': APP
}
const vorlagen = process.env['FORGE_SEITEN']
const projekte = ['eigenes', ...(vorlagen ? readdirSync(vorlagen).filter((d) => existsSync(join(vorlagen, d, 'node_modules'))) : [])]

function lege(name: string): string {
  const cwd = mkdtempSync(join(tmpdir(), `forge-seite-${name}-`))
  if (name === 'eigenes') for (const [n, t] of Object.entries(EIGENES)) { mkdirSync(dirname(join(cwd, n)), { recursive: true }); writeFileSync(join(cwd, n), t) }
  else cpSync(join(vorlagen!, name), cwd, { recursive: true, filter: (p) => !/node_modules/.test(p.slice(vorlagen!.length)) })
  symlinkSync(name === 'eigenes' ? join(root, 'node_modules') : join(vorlagen!, name, 'node_modules'), join(cwd, 'node_modules'), 'junction')
  return cwd
}

describe.skipIf(!anzeige)('Vorschau mit echtem Entwicklungsserver', () => {
  it.each(projekte)('%s: kommt von selbst, kennt die Quelle, lädt sich selbst nach', async (name) => {
    const cwd = lege(name)
    const app = ['App.jsx', 'App.vue', 'App.svelte'].find((f) => existsSync(join(cwd, 'src', f)))!
    const zeile = readFileSync(join(cwd, 'src', app), 'utf8').split('\n').findIndex((l) => l.includes('Ein Satz aus der App')) + 1
    const port = await freierPort()
    const { r, mock } = await starteProbe({
      probe: 'vorschau-server', cwd, server: { url: `http://localhost:${port}/`, stelle: '.satz' },
      script: [
        ruf('run_background', { command: `npx vite --port ${port} --strictPort`, wait_for: 'Local', wait_sec: 20 }), ruf('verify', {}), { content: '<titel>Probe-Server starten</titel>\n## Fertig\n- Ergebnis: Der Server läuft.' },
        ruf('run_command', { command: `node -e "const f=require('fs'),p='src/${app}';f.writeFileSync(p,f.readFileSync(p,'utf8').replace('Probe-Seite','Neuer Titel'))"` }), ...ende('Der Titel ist neu.')
      ]
    })
    expect(r.adresse).toBe(`localhost:${port}`)
    expect(r.name).toBe('Absatz')
    expect(texteVon(mock).find((t) => t.includes('Notiz 1 – Absatz.txt'))).toContain(`Quelle: src/${app}, Zeile ${zeile}`)
    // nachgeladen, nicht neu geladen: was in der Seite stand, ist noch da
    expect(r.nachgeladen).toEqual({ merkmal: 7, pins: ['1:fertig'], marke: true })
    // die Aenderung kam durch einen Befehl und steht trotzdem in der Zeitleiste
    expect(JSON.parse(r.punkte).map((p: { t: string }) => p.t)).toEqual(['Vorher', 'Absatz geändert'])
  }, 160_000)
})
