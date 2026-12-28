// Skript der Webseite, die fuers Handy laeuft (main/handy-seite.ts, main/handy-dienste.ts): In jeder eingebetteten Seite gilt dasselbe wie in der
// obersten, auch wenn sie einen eigenen Prozess hat - Drucken oeffnet am PC kein Fenster, und was sie kopiert, geht ans Handy statt in die
// Zwischenablage dieses PCs (seite-welt.ts). In der bedienbaren Seite richtet der Hauptprozess prompt() der obersten selbst ein, denn dort fragt
// es das Handy (main/handy-seite-skript.ts). Einziger Weg zu Forge ist der kopierte Text.
import { contextBridge, ipcRenderer } from 'electron'
import { SEITE_KOPIE_MAX } from '../core/handy-seite'
import { richteEin } from './seite-welt'

// Jeder Text geht durch den Hauptprozess: eine Schleife der Seite darf ihn damit nicht zuschuetten
const topf = { t: 0, n: 0 }
const kopiere = (t: string): boolean => {
  const jetzt = Date.now()
  if (jetzt - topf.t > 1000) Object.assign(topf, { t: jetzt, n: 0 })
  if (++topf.n > 10) return false
  const passt = t.length <= SEITE_KOPIE_MAX
  ipcRenderer.send('seite-kopie', passt ? t : null)
  return passt
}
const oben = window.top === window && process.argv.includes('--forge-bedienbar')
try { contextBridge.executeInMainWorld({ func: richteEin, args: [oben ? null : () => null, () => undefined, (t: string) => kopiere(String(t))] }) } catch { /* dann bleibt es beim Verhalten von Electron */ }
