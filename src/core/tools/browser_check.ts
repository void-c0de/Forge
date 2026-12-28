// Welle 43: Headless-Browser-Prüfung (browser_check) für Web- und UI-Projekte.
// Öffnet eine lokale URL (http/https) oder eine Projekt-HTML-Datei im unsichtbaren Browser-Fenster, sammelt console.error/warn,
// ungefangene Laufzeitfehler, fehlgeschlagene Requests (HTTP >= 400), sichtbaren DOM-/Canvas-Zustand und optional einen Screenshot.
import { isLocalUrl } from '../local-url'
import { pathToFileURL } from 'node:url'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ToolDefinition } from '../types'
import { BROWSER_TOOL } from '../types'
import { orte, resolveInCwd, toRel } from './paths'
import { TOOL_OFF } from './tool-off'
import { saveStepImages } from '../step-extra'

export interface BrowserCheckRequest {
  targetUrl: string
  displayTarget: string
  cwd: string
  waitMs: number
  selector?: string
  evalJs?: string
  screenshot?: boolean
  timeoutMs: number
  signal?: AbortSignal
}

export interface BrowserCheckSnapshot {
  ok: boolean
  status?: number
  loadError?: string
  title: string
  consoleErrors: string[]
  consoleWarnings: string[]
  networkFailures: string[]
  bodyRect?: { width: number; height: number }
  visibleText: string
  canvases?: { count: number; zeroSized: number }
  brokenImages?: number
  selectorInfo?: { found: boolean; count: number; visible: boolean; rect?: string; text?: string }
  evalResult?: string
  evalError?: string
  screenshotPath?: string
}

export type BrowserCheckApi = (req: BrowserCheckRequest) => Promise<BrowserCheckSnapshot>

export function formatBrowserCheck(displayTarget: string, s: BrowserCheckSnapshot): { ok: boolean; output: string } {
  const hasErrors = !!s.loadError || s.consoleErrors.length > 0 || !!s.evalError
  const statusHead = s.loadError
    ? `ROT (${s.loadError})`
    : hasErrors
      ? `WARNUNG (${s.consoleErrors.length} Konsolenfehler${s.evalError ? ', eval-Fehler' : ''})`
      : 'OK'
  const lines: string[] = [`BROWSER ${statusHead}: ${displayTarget}${s.title ? ` — Titel: „${s.title.slice(0, 120)}“` : ''}`]
  if (s.bodyRect) {
    lines.push(`Layout: body ${Math.round(s.bodyRect.width)}×${Math.round(s.bodyRect.height)} px` +
      (s.canvases?.count ? ` · Canvas: ${s.canvases.count}${s.canvases.zeroSized ? ` (${s.canvases.zeroSized} mit 0px!)` : ''}` : '') +
      (s.brokenImages ? ` · Kaputte Bilder: ${s.brokenImages}` : ''))
  }
  if (s.consoleErrors.length) {
    lines.push(`Konsolen-/Laufzeitfehler (${s.consoleErrors.length}):`)
    for (const e of s.consoleErrors.slice(0, 10)) lines.push(`  ✗ ${e.slice(0, 300)}`)
    if (s.consoleErrors.length > 10) lines.push(`  … (+${s.consoleErrors.length - 10} weitere)`)
  }
  if (s.consoleWarnings.length) {
    lines.push(`Warnungen (${s.consoleWarnings.length}):`)
    for (const w of s.consoleWarnings.slice(0, 5)) lines.push(`  ! ${w.slice(0, 240)}`)
  }
  if (s.networkFailures.length) {
    lines.push(`Fehlgeschlagene Requests (${s.networkFailures.length}):`)
    for (const n of s.networkFailures.slice(0, 8)) lines.push(`  - ${n.slice(0, 240)}`)
  }
  if (s.selectorInfo) {
    const si = s.selectorInfo
    lines.push(si.found
      ? `Selektor: ${si.count} Treffer, ${si.visible ? 'sichtbar' : 'unsichtbar/0px'}${si.rect ? ` (${si.rect})` : ''}${si.text ? ` · Text: „${si.text.slice(0, 160)}“` : ''}`
      : 'Selektor: NICHT gefunden')
  }
  if (s.evalError) lines.push(`eval-Fehler: ${s.evalError.slice(0, 300)}`)
  else if (s.evalResult !== undefined) lines.push(`eval: ${s.evalResult.slice(0, 800)}`)
  if (s.screenshotPath) lines.push(`Screenshot gespeichert: ${s.screenshotPath}`)
  if (s.visibleText) {
    lines.push(`Sichtbarer Text (Auszug):\n${s.visibleText.slice(0, 1200)}`)
  } else if (!s.loadError) {
    lines.push('Sichtbarer Text: (leer)')
  }
  return { ok: !s.loadError && !s.evalError, output: lines.join('\n') }
}

export const browserCheckTool: ToolDefinition = {
  name: BROWSER_TOOL,
  kind: 'read',
  description:
    'Prueft URL (http/https) oder Projekt-HTML im Headless-Browser: Konsolen-/Runtime-Fehler, kaputte Requests, Layout/Canvas-Masse, sichtbarer Text, optional eval + Screenshot.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'http(s)://...' },
      path: { type: 'string', description: 'lokale .html im Projekt' },
      wait_ms: { type: 'integer', description: 'Standard 800' },
      selector: { type: 'string', description: 'CSS-Selektor' },
      eval: { type: 'string', description: 'JS im Seitenkontext' },
      screenshot: { type: 'boolean', description: 'PNG in .forge/tmp' }
    }
  },
  async run(args, ctx) {
    if (!ctx.browserCheck) {
      return { ok: false, output: TOOL_OFF[BROWSER_TOOL]! }
    }
    const rawUrl = typeof args.url === 'string' ? args.url.trim() : ''
    const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
    if (!rawUrl && !rawPath) return { ok: false, output: 'Bitte url (http/https) oder path (HTML-Datei im Projekt) angeben.' }

    let targetUrl: string
    let displayTarget: string
    if (rawUrl) {
      if (!/^https?:\/\//i.test(rawUrl)) {
        return { ok: false, output: 'Nur http:// oder https:// in url erlaubt (für lokale Dateien im Projekt bitte path nutzen).' }
      }
      if (!isLocalUrl(rawUrl)) {
        return { ok: false, output: 'Nur lokale Adressen erlaubt (localhost, 127.0.0.1, Heimnetz). Forge ruft keine Internetseiten auf.' }
      }
      targetUrl = rawUrl
      displayTarget = rawUrl
    } else {
      const abs = resolveInCwd(orte(ctx), rawPath)
      const st = await stat(abs).catch(() => null)
      if (!st || !st.isFile()) return { ok: false, output: `Datei nicht gefunden: ${toRel(orte(ctx), abs)}` }
      targetUrl = pathToFileURL(abs).href
      displayTarget = toRel(orte(ctx), abs)
    }

    const waitMs = Math.max(0, Math.min(10_000, Math.floor(Number(args.wait_ms ?? 800) || 800)))
    const selector = typeof args.selector === 'string' && args.selector.trim() ? args.selector.trim() : undefined
    const evalJs = typeof args.eval === 'string' && args.eval.trim() ? args.eval.trim() : undefined
    const screenshot = args.screenshot === true

    const snap = await ctx.browserCheck({
      targetUrl,
      displayTarget,
      cwd: ctx.cwd,
      waitMs,
      selector,
      evalJs,
      screenshot,
      timeoutMs: Math.min(ctx.commandTimeoutSec * 1000, 25_000),
      signal: ctx.signal
    })
    // Welle 74: Screenshot auch fuer die Schritt-Zeile ablegen (die Datei unter .forge/tmp wird irgendwann aufgeraeumt)
    const shot = snap.screenshotPath ? await readFile(join(ctx.cwd, snap.screenshotPath)).catch(() => null) : null
    const images = shot ? saveStepImages([{ data: shot, name: displayTarget }]) : []
    return { ...formatBrowserCheck(displayTarget, snap), ...(images.length ? { extra: { images } } : {}) }
  }
}
