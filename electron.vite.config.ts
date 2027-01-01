import { defineConfig } from 'electron-vite'
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { ausOrdner, huelleKennung } from './scripts/huelle.mjs'

function git(args: string): string {
  try { return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' }
}
// Welle 15: Build-Kennung fuer das Auto-Update. Die GitHub-Actions setzen FORGE_BUILD, FORGE_HOTFIX (Nummern aus build/ausgabe.json,
// scripts/ausgabe.mjs) und FORGE_SHA (Commit); lokal gebaut = Build 0 (eigener Build ohne Nummer) und der Commit aus git.
const forgeSha = /^[0-9a-f]{7,40}$/i.test(process.env['FORGE_SHA'] ?? '') ? process.env['FORGE_SHA']!.toLowerCase() : git('rev-parse HEAD')
const forgeBuild = Math.max(0, Math.floor(Number(process.env['FORGE_BUILD']) || 0))
const forgeHotfix = Math.max(0, Math.floor(Number(process.env['FORGE_HOTFIX']) || 0))
const pkgVersion = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version
const buildDefines = {
  __FORGE_VERSION__: JSON.stringify(pkgVersion),
  __FORGE_COMMIT__: JSON.stringify(forgeSha ? forgeSha.slice(0, 7) : 'unbekannt'),
  __FORGE_BUILT_AT__: JSON.stringify(new Date().toISOString()),
  __FORGE_BUILD__: JSON.stringify(forgeBuild),
  __FORGE_HOTFIX__: JSON.stringify(forgeHotfix),
  __FORGE_SHA__: JSON.stringify(forgeSha),
  // Kleine Patches passen nur auf genau diese Huelle (scripts/huelle.mjs)
  __FORGE_HUELLE__: JSON.stringify(huelleKennung(ausOrdner(process.cwd())))
}
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import lizenzen from './scripts/lizenzen-plugin.mjs'
import { buildSync } from 'esbuild'

/** Skripte der Vorschau-Seiten (am PC und fuers Handy): laufen mit sandbox und muessen darum CommonJS sein (die uebrigen Preloads sind ES-Module). */
const seitenSkript = {
  name: 'forge-seite',
  writeBundle: (): void => { buildSync({ entryPoints: [resolve('src/preload/seite.ts'), resolve('src/preload/seite-handy.ts')], outdir: resolve('out/preload'), outExtension: { '.js': '.cjs' }, bundle: true, format: 'cjs', platform: 'browser', target: 'chrome140', external: ['electron'], logLevel: 'warning' }) }
}

// gsap (Titel-Effekt) steht seit Welle 74 auch am PC in package.json. Wer node_modules noch nicht neu eingerichtet hat, nimmt solange die Kopie der App.
const gsap: Record<string, string> = existsSync(resolve('node_modules/gsap')) ? {} : { gsap: resolve('mobile/node_modules/gsap') }

export default defineConfig({
  main: {
    plugins: [lizenzen()],
    // ws ohne seine freiwilligen Zusatzpakete (nicht installiert): beim Einbinden wuerden sie sonst zu leeren Attrappen
    define: { ...buildDefines, 'process.env.WS_NO_BUFFER_UTIL': '"1"', 'process.env.WS_NO_UTF_8_VALIDATE': '"1"' },
    resolve: { alias: { '@core': resolve('src/core') } },
    // Welle 74: index.js = kleiner Einstieg mit Zwischenspeicher fuer den uebersetzten Code (start.ts), haupt.js = Forge (index.ts)
    // Die drei Laufzeit-Pakete kommen mit hinein: sonst liest jeder Start rund 200 einzelne Dateien (zod mit allen Sprachen) aus dem Archiv.
    build: {
      externalizeDeps: { exclude: ['undici', 'ws', 'zod'] },
      // Welle 96: sprache-arbeiter.js = eigener Prozess der Spracherkennung (utilityProcess, src/main/sprache-wire.ts)
      rollupOptions: { input: { index: resolve('src/main/start.ts'), haupt: resolve('src/main/index.ts'), 'sprache-arbeiter': resolve('src/main/sprache-arbeiter.ts') } }
    }
  },
  preload: { plugins: [seitenSkript] },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@core': resolve('src/core'),
        ...gsap
      }
    },
    plugins: [react(), lizenzen()],
    // Welle 72: electron-vite laesst den Code sonst unverkleinert (Startdatei 5,3 statt 1,5 MB). Ab 2 MB warnt der Build -
    // dann ist vermutlich etwas Grosses fest in den Start geraten statt per import() nachgeladen zu werden.
    build: { minify: 'esbuild', chunkSizeWarningLimit: 2000 }
  }
})
