// Welle 74: Einstieg der gebauten App (out/main/index.js). Drei Aufgaben, bevor das eigentliche Forge laedt (index.ts -> out/main/haupt.js):
// - Windows: Ist eine andere Fassung auf diesem PC gemeint (alte Verknuepfung auf die einzelne Forge.exe, festgehaltene fruehere Version),
//   die starten und selbst enden (installation.ts startWeiche).
// - Nach einem kleinen Patch (Welle 81): Startet diese Fassung nicht, soll Forge enden, damit das Hilfsskript die vorige zurueckholt.
// - Den uebersetzten Programmcode vom letzten Start wiederverwenden (V8-Zwischenspeicher, rund 2 MB neben Chromiums eigenem). Fehlt oder passt
//   er nicht (neue Version), uebersetzt V8 wie immer und legt ihn neu an. Node merkt sich dazu Laenge und Pruefsumme des Quelltexts: Nach einem
//   Patch, der nur die app.asar tauscht, laeuft darum nie alter Code (test/w81-patch-start-e2e.test.ts).
import { app } from 'electron'
import { spawn } from 'node:child_process'
import { enableCompileCache } from 'node:module'
import { dirname, join } from 'node:path'
import { cleanChildEnv, eigeneLage, helperSpawnOptions, installationMerken, patchUmgebung, probeBeginnen, startWeiche, windowsReplaceCommand } from './installation'

async function weitergeleitet(): Promise<boolean> {
  if (process.platform !== 'win32' || !app.isPackaged) return false
  const lage = eigeneLage(app.getPath('appData'), true)
  const ziel = startWeiche(lage)
  if (!ziel) { installationMerken(lage, false); return false }
  return new Promise((r) => {
    const c = spawn(ziel, process.argv.slice(1), { detached: true, stdio: 'ignore', cwd: dirname(ziel), env: cleanChildEnv(process.env, { FORGE_WEICHE: '1' }) })
    c.once('spawn', () => { c.unref(); r(true) })
    c.once('error', () => r(false)) // Datei weg oder gesperrt: diese Fassung laeuft weiter
  })
}

/** Der PC ging aus, waehrend ein kleiner Patch auf Probe lief: Das Hilfsskript passt noch einmal auf. Erst weiter, wenn seine erste Stufe fertig
 *  ist - endete Forge vorher, risse es sie mit (updater.ts apply). */
function patchWache(): Promise<void> {
  const u = patchUmgebung(process.execPath, eigeneLage(app.getPath('appData'), true).dataDir), { cmd, args } = windowsReplaceCommand(u.FORGE_UPD_SCRIPT)
  return new Promise((r) => {
    const c = spawn(cmd, args, helperSpawnOptions(cleanChildEnv(process.env, { ...u, FORGE_UPD_WACHE: '1' }), app.getPath('temp')))
    c.once('exit', () => r())
    c.once('error', () => r())
    setTimeout(r, 10_000).unref()
  })
}

let wache: Promise<void> | undefined
probeBeginnen(() => app.exit(1), process.env, process.execPath, process.platform === 'win32' && app.isPackaged ? () => { wache = patchWache() } : undefined)
try { await wache } catch { /* dann passt niemand auf, Forge startet trotzdem */ }
let weg = false
try { weg = await weitergeleitet() } catch { /* dann laeuft diese Fassung */ }
if (weg) app.exit(0)
else {
  try {
    const base = process.env['FORGE_E2E_CONFIG'] && process.env['FORGE_E2E_DATA'] ? process.env['FORGE_E2E_DATA'] : app.getPath('appData')
    enableCompileCache(join(base, 'Forge', 'Code Cache', 'haupt'))
  } catch { /* nur schneller, nie noetig */ }
  await import('./index')
}
