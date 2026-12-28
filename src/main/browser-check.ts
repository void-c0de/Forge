// Welle 43: Verstecktes, isoliertes Electron-BrowserWindow für browser_check.
// Nutzt eine flüchtige In-Memory-Partition (kein Zugriff auf fremde Sitzungen, nodeIntegration aus, sandbox an),
// fängt Konsolenfehler, ungefangene Exceptions, HTTP-Fehler (>= 400), Layout-/Canvas-Maße und Screenshots ein.
import { isLocalUrl } from '../core/local-url'
import { INS_LEERE } from './fenster-sperre'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserCheckApi, BrowserCheckRequest, BrowserCheckSnapshot } from '../core/tools/browser_check'

let seq = 0

export const runElectronBrowserCheck: BrowserCheckApi = async (req: BrowserCheckRequest): Promise<BrowserCheckSnapshot> => {
  const { BrowserWindow } = await import('electron')
  const consoleErrors: string[] = []
  const consoleWarnings: string[] = []
  const networkFailures: string[] = []
  const part = `temp:forge-bcheck-${++seq}`

  const { alsNebenfenster } = await import('./forge-fenster')
  const win = alsNebenfenster(new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    webPreferences: {
      partition: part,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  }))

  let aborted = false
  const onAbort = (): void => {
    aborted = true
    try { if (!win.isDestroyed()) win.destroy() } catch { /* ignore */ }
  }
  req.signal?.addEventListener('abort', onAbort, { once: true })

  const hardTimer = setTimeout(() => {
    aborted = true
    try { if (!win.isDestroyed()) win.destroy() } catch { /* ignore */ }
  }, req.timeoutMs)

  try {
    const wc = win.webContents
    // Zweiter Riegel (z. B. WebRTC ueber TCP): nur dieser PC und das Heimnetz sind direkt zu erreichen, wie in isLocalHost
    await wc.session.setProxy({ ...INS_LEERE, proxyBypassRules: 'localhost,127.0.0.0/8,[::1],10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,169.254.0.0/16,[fc00::]/7,[fe80::]/10' })
    wc.setAudioMuted(true)
    // Neue Popups / window.open im Prüf-Fenster blockieren
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))

    wc.on('console-message', (ev) => {
      const loc = ev.sourceId ? ` (${ev.sourceId.split('/').pop()}:${ev.lineNumber})` : ''
      const msg = `${ev.message}${loc}`
      if (ev.level === 'error') consoleErrors.push(msg)
      else if (ev.level === 'warning') consoleWarnings.push(msg)
    })

    // Regel 5: keine Anfragen ins Internet (CDNs, Analytics …) – nur lokal/Heimnetz
    wc.session.webRequest.onBeforeRequest((details, cb) => {
      if (isLocalUrl(details.url)) return cb({})
      networkFailures.push(`BLOCKIERT (extern, Regel: keine Cloud-Aufrufe) ${details.method} ${details.url}`)
      cb({ cancel: true })
    })
    wc.session.webRequest.onCompleted((details) => {
      if (details.statusCode >= 400) {
        networkFailures.push(`HTTP ${details.statusCode} ${details.method} ${details.url}`)
      }
    })
    wc.session.webRequest.onErrorOccurred((details) => {
      if (details.error && details.error !== 'net::ERR_ABORTED') {
        networkFailures.push(`${details.error} ${details.method} ${details.url}`)
      }
    })

    let loadError: string | undefined
    try {
      await wc.loadURL(req.targetUrl)
    } catch (e) {
      loadError = (e as Error).message || 'Laden fehlgeschlagen'
    }

    if (aborted) {
      return {
        ok: false,
        loadError: req.signal?.aborted ? 'Abgebrochen' : `Zeitlimit (${Math.round(req.timeoutMs / 1000)} s) überschritten`,
        title: '',
        consoleErrors,
        consoleWarnings,
        networkFailures,
        visibleText: ''
      }
    }

    if (!loadError && req.waitMs > 0) {
      await new Promise((r) => setTimeout(r, req.waitMs))
    }

    if (aborted || win.isDestroyed()) {
      return { ok: false, loadError: 'Prüf-Fenster vorzeitig beendet', title: '', consoleErrors, consoleWarnings, networkFailures, visibleText: '' }
    }

    // DOM-, Canvas- und Selektor-Inspektion im Seitenkontext
    const inspectScript = `(() => {
      const rect = document.body ? document.body.getBoundingClientRect() : { width: 0, height: 0 };
      const canvases = Array.from(document.querySelectorAll('canvas'));
      const zeroSized = canvases.filter((c) => { const r = c.getBoundingClientRect(); return r.width === 0 || r.height === 0; }).length;
      const brokenImages = Array.from(document.querySelectorAll('img')).filter((i) => i.complete && i.naturalWidth === 0).length;
      const text = (document.body ? document.body.innerText : '') || '';
      const sel = ${JSON.stringify(req.selector ?? null)};
      let selectorInfo = undefined;
      if (sel) {
        try {
          const all = Array.from(document.querySelectorAll(sel));
          if (!all.length) selectorInfo = { found: false, count: 0, visible: false };
          else {
            const r = all[0].getBoundingClientRect();
            selectorInfo = {
              found: true,
              count: all.length,
              visible: r.width > 0 && r.height > 0,
              rect: Math.round(r.width) + 'x' + Math.round(r.height) + '@' + Math.round(r.left) + ',' + Math.round(r.top),
              text: (all[0].innerText || all[0].textContent || '').trim().slice(0, 200)
            };
          }
        } catch (err) {
          selectorInfo = { found: false, count: 0, visible: false, text: 'Ungültiger Selektor: ' + String(err) };
        }
      }
      return {
        title: document.title || '',
        bodyRect: { width: rect.width, height: rect.height },
        canvases: { count: canvases.length, zeroSized },
        brokenImages,
        visibleText: text.replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 1500),
        selectorInfo
      };
    })()`

    let dom: {
      title: string
      bodyRect?: { width: number; height: number }
      canvases?: { count: number; zeroSized: number }
      brokenImages?: number
      visibleText: string
      selectorInfo?: BrowserCheckSnapshot['selectorInfo']
    } = { title: '', visibleText: '' }

    if (!loadError) {
      try {
        dom = await wc.executeJavaScript(inspectScript, true)
      } catch (e) {
        consoleErrors.push(`DOM-Prüfung fehlgeschlagen: ${(e as Error).message}`)
      }
    }

    let evalResult: string | undefined
    let evalError: string | undefined
    if (!loadError && req.evalJs) {
      try {
        const val = await wc.executeJavaScript(`(async () => { const r = await (${req.evalJs}); return typeof r === 'string' ? r : JSON.stringify(r); })()`, true)
        evalResult = val === undefined ? 'undefined' : String(val)
      } catch (e) {
        evalError = (e as Error).message
      }
    }

    let screenshotPath: string | undefined
    if (!loadError && req.screenshot && !win.isDestroyed()) {
      try {
        const img = await wc.capturePage()
        const png = img.toPNG()
        const rel = `.forge/tmp/browser-${Date.now()}.png`
        const outDir = join(req.cwd, '.forge', 'tmp')
        mkdirSync(outDir, { recursive: true })
        writeFileSync(join(req.cwd, rel), png)
        screenshotPath = rel
      } catch (e) {
        consoleWarnings.push(`Screenshot fehlgeschlagen: ${(e as Error).message}`)
      }
    }

    return {
      ok: !loadError && !evalError,
      ...(loadError ? { loadError } : {}),
      title: dom.title,
      consoleErrors,
      consoleWarnings,
      networkFailures,
      bodyRect: dom.bodyRect,
      visibleText: dom.visibleText,
      canvases: dom.canvases,
      brokenImages: dom.brokenImages,
      selectorInfo: dom.selectorInfo,
      ...(evalResult !== undefined ? { evalResult } : {}),
      ...(evalError ? { evalError } : {}),
      ...(screenshotPath ? { screenshotPath } : {})
    }
  } finally {
    clearTimeout(hardTimer)
    req.signal?.removeEventListener('abort', onAbort)
    try { if (!win.isDestroyed()) win.destroy() } catch { /* ignore */ }
  }
}
