// Zurueck-Geste von Android mit Vorschau (ab Android 14): der Chat folgt dem Finger, bevor losgelassen wird. Aeltere Geraete melden nur
// das Ende - dann laeuft der gewoehnliche Weg (@capacitor/app, lib/native.ts).
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { uiStand } from '../state/ui'
import { zurueckGeste } from '../ui/ebenen'
import { isNative } from './native'

interface GesteApi { addListener(n: 'start' | 'weiter' | 'ab' | 'zurueck', f: (e: { p?: number }) => void): Promise<PluginListenerHandle>; an(): Promise<void> }

export function zurueckGesteAn(zurueck: () => void): () => void {
  if (!isNative()) return () => undefined
  const G = registerPlugin<GesteApi>('ForgeGeste')
  const h: Promise<PluginListenerHandle>[] = []
  const frei = (): boolean => { const u = uiStand(); return !u.gross && !u.menue && !u.seiten.length && !document.querySelector('.ph')?.classList.contains('kb') }
  try {
    h.push(G.addListener('start', () => { if (frei()) zurueckGeste.start() }))
    h.push(G.addListener('weiter', (e) => zurueckGeste.weiter(e.p ?? 0)))
    h.push(G.addListener('ab', () => { zurueckGeste.ende(false) }))
    h.push(G.addListener('zurueck', () => { if (!zurueckGeste.ende(true)) zurueck() }))
    void G.an().catch(() => undefined)
  } catch { /* aelteres Geraet */ }
  return () => { for (const x of h) void x.then((l) => l.remove()).catch(() => undefined) }
}
