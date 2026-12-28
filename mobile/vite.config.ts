import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Welle 15: Build-Kennung fuer das Auto-Update der App. android.yml setzt FORGE_BUILD, FORGE_HOTFIX (build/ausgabe.json) und FORGE_SHA (Commit);
// lokal gebaut = Build 0 und der Commit aus git.
function gitHead(): string {
  try { return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' }
}
const forgeSha = /^[0-9a-f]{7,40}$/i.test(process.env['FORGE_SHA'] ?? '') ? process.env['FORGE_SHA']!.toLowerCase() : gitHead()
const forgeBuild = Math.max(0, Math.floor(Number(process.env['FORGE_BUILD']) || 0))
const forgeHotfix = Math.max(0, Math.floor(Number(process.env['FORGE_HOTFIX']) || 0))

// Eigenstaendiges Projekt: gehoert NICHT zum Electron-Build von Forge.
export default defineConfig({
  plugins: [react()],
  base: './',
  // Bausteine des PCs (../src) teilen sich React, marked und die Schrift mit der App; Code-Farben nur fuer die gaengigen Sprachen
  resolve: {
    dedupe: ['react', 'react-dom', 'marked', 'highlight.js'],
    alias: { 'highlight.js/lib/common': fileURLToPath(new URL('./src/lib/hljs.ts', import.meta.url)) }
  },
  define: {
    __FORGE_BUILD__: JSON.stringify(forgeBuild),
    __FORGE_HOTFIX__: JSON.stringify(forgeHotfix),
    __FORGE_SHA__: JSON.stringify(forgeSha)
  },
  build: { outDir: 'dist', target: 'es2022', chunkSizeWarningLimit: 900 },
  test: { include: ['test/**/*.test.{ts,tsx}'], environment: 'node' }
})
