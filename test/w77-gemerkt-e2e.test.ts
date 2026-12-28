// Welle 77: Der zuletzt offene Chat uebersteht einen Absturz. Chromium schreibt localStorage erst spaet auf die Platte; main/gemerkt.ts
// holt das vor. Im echten Electron, beendet mit SIGKILL:   env -u NODE_OPTIONS xvfb-run -a npx vitest run test/w77-gemerkt-e2e.test.ts
import { afterAll, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const req = createRequire(import.meta.url)
const wurzel = resolve(import.meta.dirname, '..')
const dir = mkdtempSync(join(tmpdir(), 'forge-w77-gemerkt-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const HAUPT = `
import { app, BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sichereGemerktesBald } from '${wurzel}/src/main/gemerkt'
const [art, daten, ohne] = process.argv.slice(-3)
app.setPath('userData', daten)
const warte = (ms) => new Promise((r) => setTimeout(r, ms))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadFile(join(import.meta.dirname, 'seite.html'))
  const js = (c) => win.webContents.executeJavaScript(c)
  if (art === 'lies') { writeFileSync(join(daten, 'erg.txt'), String(await js("localStorage.getItem('forge.ui.chat')"))); app.quit(); return }
  for (const id of ['A', 'B', 'A', 'C']) { await js("localStorage.setItem('forge.ui.chat', '" + id + "')"); if (ohne !== 'ohne') sichereGemerktesBald(); await warte(300) }
  await warte(1700)
  process.kill(process.pid, 'SIGKILL')
})`

describe.skipIf(process.platform !== 'linux' || !process.env['DISPLAY'])('Gemerktes nach einem Absturz', () => {
  const lauf = (...a: string[]): Promise<void> => new Promise((ok) => {
    const env = { ...process.env }
    delete env['NODE_OPTIONS']; delete env['ELECTRON_RUN_AS_NODE']
    const p = spawn(req('electron') as unknown as string, ['--no-sandbox', '--disable-gpu', join(dir, 'm.mjs'), ...a], { env, stdio: 'ignore' })
    const uhr = setTimeout(() => p.kill('SIGKILL'), 20_000)
    p.on('close', () => { clearTimeout(uhr); ok() })
  })
  it('der zuletzt offene Chat steht schon nach gut einer Sekunde auf der Platte', async () => {
    writeFileSync(join(dir, 'haupt.ts'), HAUPT)
    writeFileSync(join(dir, 'seite.html'), '<!doctype html><title>x</title>')
    ;(req('esbuild') as typeof import('esbuild')).buildSync({ bundle: true, platform: 'node', external: ['electron'], logLevel: 'silent', entryPoints: [join(dir, 'haupt.ts')], format: 'esm', outfile: join(dir, 'm.mjs') })
    const nach = async (ohne: string): Promise<string> => {
      const daten = mkdtempSync(join(dir, 'd-'))
      await lauf('schreib', daten, ohne)
      await lauf('lies', daten, ohne)
      return existsSync(join(daten, 'erg.txt')) ? readFileSync(join(daten, 'erg.txt'), 'utf8') : 'kein Ergebnis'
    }
    expect(await nach('ohne')).not.toBe('C') // so war es: Chromium laesst sich Zeit
    expect(await nach('mit')).toBe('C')
  }, 60_000)
})
