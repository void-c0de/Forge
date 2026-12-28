// Welle 74: Einstellung „Modell beim Start laden“ (server.loadOnStart, Standard aus). Kurz nach dem Start von Forge den Modell-Server
// starten und das Modell laden, damit der erste Auftrag nicht darauf wartet. GPU-Regel: Laeuft ein anderer Modell-Server, passiert nichts;
// gestartet wird nur ueber den ServerManager, der nie einen zweiten startet.
import type { ServerStartResult, ServerStatus, Settings } from '../core/types'

export interface ModellStartDeps {
  settings(): Settings
  status(): Promise<ServerStatus>
  start(): Promise<ServerStartResult>
  busy(): boolean
  fetch: typeof fetch
}
export type ModellStartErgebnis = 'aus' | 'fremd' | 'kein-server' | 'beschaeftigt' | 'geladen' | 'fehler'

export async function ladeModellBeimStart(d: ModellStartDeps): Promise<ModellStartErgebnis> {
  const s = d.settings()
  if (!s.server.loadOnStart) return 'aus'
  if (d.busy()) return 'beschaeftigt' // ein Auftrag laedt das Modell ohnehin
  let st = await d.status()
  if (st.otherModelProcesses?.length) return 'fremd'
  if (st.state !== 'running' && st.state !== 'foreign') {
    if (!s.server.autoStart) return 'kein-server'
    const r = await d.start()
    if (!r.ok) return 'kein-server'
    st = r.status
  }
  if (d.busy()) return 'beschaeftigt'
  // llama-swap laedt das Modell, sobald seine Adresse gefragt wird; /health rechnet nichts und belegt keinen Platz im Zwischenspeicher
  const url = `${s.model.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '')}/upstream/${encodeURIComponent(s.model.model)}/health`
  try {
    const r = await d.fetch(url, { headers: s.model.apiKey ? { Authorization: `Bearer ${s.model.apiKey}` } : {}, signal: AbortSignal.timeout(180_000) })
    return r.ok ? 'geladen' : 'fehler' // 404 = kein llama-swap: dann ist das Modell mit dem Server schon da
  } catch { return 'fehler' }
}

/** Beim Programmstart aufrufen: wartet, bis das Fenster steht. */
export function scheduleModellStart(delayMs = 2500): void {
  setTimeout(() => {
    void Promise.all([import('./settings'), import('./services'), import('./runs')]).then(([{ loadSettings }, { serverManager }, { isRunBusy }]) =>
      ladeModellBeimStart({ settings: loadSettings, status: () => serverManager.status(), start: () => serverManager.start(), busy: isRunBusy, fetch: globalThis.fetch })
    ).then((r) => { if (r !== 'aus') console.log(`[modell] beim Start laden: ${r}`) }).catch((e: Error) => console.log(`[modell] beim Start laden: ${e.message}`))
  }, delayMs)
}
