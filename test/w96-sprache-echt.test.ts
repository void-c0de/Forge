// Welle 96: echter Durchlauf ohne Fenster - lädt die Spracherkennung wirklich (rund 683 MB von Hugging Face und aus der npm-Registry),
// startet den Arbeiter als Electron-utilityProcess und lässt ihn einen öffentlichen Testsatz erkennen. Gedacht für Windows auf GitHub
// (Job „sprache“ in .github/workflows/pruefung.yml): dort zeigt sich, ob die Windows-Bibliothek lädt. Läuft NUR mit FORGE_SPRACHE_ECHT=1 und nach
// „npm run build“, gehört also nicht zur normalen Testreihe. FORGE_SPRACHE_ORDNER=<Ordner> nimmt schon Geladenes (nichts wird geholt).
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { SprachLader } from '../src/main/sprache-laden'

const echt = process.env['FORGE_SPRACHE_ECHT'] === '1'
const wurzel = resolve(import.meta.dirname, '..')
/** Öffentlicher Testsatz aus dem Repository des Modells (feste Revision, Prüfsumme): eine künstliche deutsche Stimme, 2,8 Sekunden. */
const SATZ = { url: 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/1b9656b62082e659d631466eedad15e7fa75b2e0/test_wavs/de.wav', bytes: 121388, sha256: '36d3c4845b9808a1656a2a2e92d884590e2db94389e6fe559643291ae0cd3710' }

describe.skipIf(!echt)('Spracherkennung echt (nur mit FORGE_SPRACHE_ECHT=1)', () => {
  it('lädt Bibliothek und Modell, prüft sie, und der Arbeiter erkennt einen kurzen Satz', async () => {
    expect(existsSync(join(wurzel, 'out/main/sprache-arbeiter.js')), 'erst bauen: npm run build').toBe(true)
    const ordner = process.env['FORGE_SPRACHE_ORDNER'] ?? join(mkdtempSync(join(tmpdir(), 'forge-sprache-echt-')), 'sprache')
    mkdirSync(ordner, { recursive: true })
    const lader = new SprachLader({ ordner: () => ordner, plattform: process.platform, arch: process.arch, melde: () => undefined })
    expect(lader.stand().unterstuetzt).toBe(true)
    // Hugging Face bremst manchmal (Antwort 429): ein paar Anläufe, jeder setzt dort fort, wo der vorige stand
    for (let n = 0; n < 6 && !lader.stand().bereit; n++) {
      if (n) await new Promise((r) => setTimeout(r, 30_000))
      const s = await lader.laden()
      if (s.fehler) console.log(`Anlauf ${n + 1}: ${s.fehler}`)
    }
    expect(lader.stand()).toMatchObject({ bereit: true, fehler: null })
    expect(await lader.bibliothekOk()).toBe(true)

    const ton = join(ordner, '..', 'satz.wav')
    if (!existsSync(ton)) { const r = await fetch(SATZ.url); expect(r.status).toBe(200); writeFileSync(ton, Buffer.from(await r.arrayBuffer())) }
    const inhalt = readFileSync(ton)
    expect(inhalt.length).toBe(SATZ.bytes)
    expect(createHash('sha256').update(inhalt).digest('hex')).toBe(SATZ.sha256)

    const electron = createRequire(import.meta.url)('electron') as unknown as string
    const env = { ...process.env }
    delete env['ELECTRON_RUN_AS_NODE']
    delete env['NODE_OPTIONS']
    const schalter = [join(wurzel, 'scripts/sprache-probe.cjs'), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), ordner, ton]
    const ohneBild = process.platform === 'linux' && !process.env['DISPLAY'] // Linux ohne Bildschirm: unsichtbarer Bildschirm (xvfb)
    const r = spawnSync(ohneBild ? 'xvfb-run' : electron, ohneBild ? ['-a', electron, ...schalter] : schalter, { env, encoding: 'utf8', timeout: 180_000 })
    const zeile = (r.stdout ?? '').split('\n').find((l) => l.startsWith('SPRACHE_PROBE '))
    expect(zeile, `keine Antwort der Probe. Ausgabe: ${(r.stdout ?? '').slice(-1500)} ${(r.stderr ?? '').slice(-1500)}`).toBeTruthy()
    const aus = JSON.parse(zeile!.slice('SPRACHE_PROBE '.length)) as { text?: string; fehler?: string; ausgabe?: string; ms?: number }
    console.log(`Spracherkennung unter ${process.platform}: ${JSON.stringify(aus)}`)
    expect(aus.fehler, aus.ausgabe).toBeUndefined()
    const worte = (aus.text ?? '').toLowerCase()
    expect(worte).toContain('ende') // „Alles hat ein Ende, nur die Wurst hat zwei.“
    expect(worte).toContain('wurst')
  }, 40 * 60_000)
})
