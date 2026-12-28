// Skript der Vorschau-Seite (<webview>): sandbox und contextIsolation sind an, die Seite sieht weder Forge noch Electron. Einziger Weg nach
// aussen ist sendToHost an die Vorschau, in der diese Seite gerade steckt; Inhalt siehe lib/zeiger.ts. Laeuft auch in eingebetteten Seiten,
// dort aber nur, was sie selbst sehen (seite-welt.ts); gezeigt wird immer von der obersten Seite aus.
import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { starteZeiger, type Frage, type Meldung } from '../renderer/src/lib/zeiger'
import { richteEin } from './seite-welt'

// Die Seite bekommt nur zwei Funktionen mit Text hinein und Text heraus; alert und confirm faengt der Hauptprozess selbst ab
try {
  contextBridge.executeInMainWorld({
    func: richteEin,
    args: [(t: string, v: string) => ipcRenderer.sendSync('vorschau-prompt', String(t).slice(0, 4000), String(v).slice(0, 4000)) as string | null, () => { ipcRenderer.sendSync('vorschau-drucken') }]
  })
} catch { /* dann bleibt es beim Verhalten von Electron */ }

if (window.top === window) {
  const z = starteZeiger(window, (m: Meldung) => ipcRenderer.sendToHost('zeiger', m), (code) => webFrame.executeJavaScript(code))
  ipcRenderer.on('frage', (_e, f: Frage) => { try { z.frage(f) } catch { /* Seite gerade im Umbau */ } })
  const bereit = (): void => ipcRenderer.sendToHost('zeiger', { k: 'bereit', vw: window.innerWidth, vh: window.innerHeight } satisfies Meldung)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bereit, { once: true })
  else bereit()
}
