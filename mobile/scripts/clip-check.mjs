// Clip-Check: prueft alle Bildschirme der Handy-App in vielen Viewports auf abgeschnittene Inhalte.
// Startet einen Vite-Dev-Server im Mock-Modus (?mock=1, nur erfundene Testdaten), simuliert
// Android-Systemleisten (safe-area) und optional groessere Systemschrift, meldet Funde und endet mit Code 1.
// Aufruf: npm run clip-check            (alle Viewports)
//         npm run clip-check -- --shots <ordner>   (zusaetzlich Screenshots ablegen)
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
let chromium
try { ({ chromium } = require('playwright')) } catch {
  try { ({ chromium } = require('/opt/node-tools/node_modules/playwright')) } catch {
    console.error('Playwright fehlt. Installieren mit: npm i -D playwright && npx playwright install chromium'); process.exit(2)
  }
}

const args = process.argv.slice(2)
const shotsIdx = args.indexOf('--shots')
const SHOTS = shotsIdx >= 0 ? args[shotsIdx + 1] : null
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const PORT = 4317
const BASE = `http://127.0.0.1:${PORT}/`
const ROOT = fileURLToPath(new URL('..', import.meta.url))

const VIEWPORTS = [
  [320, 568], [360, 640], [360, 740], [360, 800], [384, 854], [393, 873], [412, 915], [430, 932], [800, 360], [915, 412]
]
// Systemleisten: Statusleiste oben, Navigationsleiste unten (im Querformat seitlich).
const insetsFor = (w, h) => (w > h ? { t: 24, b: 0, l: 0, r: 48 } : { t: 32, b: 48, l: 0, r: 0 })
const VARIANTS = [{ name: 'normal', font: 1 }, { name: 'schrift130', font: 1.3 }]

const SCREENS = [
  { name: 'koppeln', url: '?mock=1&screen=pair' },
  { name: 'koppeln-tastatur', url: '?mock=1&screen=pair', keyboard: '.pair input.field' },
  { name: 'sitzungen', url: '?mock=1&screen=sessions' },
  { name: 'neue-sitzung', url: '?mock=1&screen=sessions', click: '.fab' },
  { name: 'chat', url: '?mock=1&screen=chat' },
  { name: 'chat-tastatur', url: '?mock=1&screen=chat', keyboard: '.composer textarea' },
  { name: 'chat-modus', url: '?mock=1&screen=chat', click: '.mode-chip' },
  { name: 'chat-freigabe', url: '?mock=1&screen=chat', permission: true },
  { name: 'galaxie', url: '?mock=1&screen=galaxy' },
  { name: 'galaxie-legende', url: '?mock=1&screen=galaxy', click: '.gx-btn' },
  { name: 'status', url: '?mock=1&screen=status' },
  // Welle 15: Update-Knopf oben rechts, Karte "Update Build N" (Laden, Erlaubnis fehlt), Karte "Updates" im Status
  { name: 'sitzungen-update', url: '?mock=1&screen=sessions&update=1' },
  { name: 'chat-update', url: '?mock=1&screen=chat&update=1' },
  { name: 'update-karte', url: '?mock=1&screen=sessions&update=1', click: '.upd-pill' },
  { name: 'update-laedt', url: '?mock=1&screen=status&update=1&updphase=downloading', click: '.upd-pill' },
  { name: 'update-erlaubnis', url: '?mock=1&screen=status&update=1&updphase=perm', click: '.upd-pill' },
  { name: 'status-updates', url: '?mock=1&screen=status&update=1', scrollTo: '#updates' }
]

function startServer() {
  const p = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Vite startet nicht')), 30000)
    p.stdout.on('data', (d) => { if (String(d).includes('Local')) { clearTimeout(t); resolve(p) } })
    p.on('exit', (c) => reject(new Error('Vite beendet: ' + c)))
  })
}

// Laeuft im Browser: sucht sichtbare Inhalte ausserhalb des nutzbaren Bereichs.
function inspect({ ins, kbH }) {
  const W = window.innerWidth, H = window.innerHeight - kbH
  const out = []
  const sel = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '')
  if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push(`horizontaler Ueberlauf der Seite (${document.documentElement.scrollWidth} > ${window.innerWidth})`)
  const scrollable = (el) => { const s = getComputedStyle(el); return /(auto|scroll)/.test(s.overflowY + s.overflowX) }
  const visible = (el) => { const s = getComputedStyle(el); return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05 }
  const contentSel = 'button, input, textarea, a, h1, h2, h3, p, .logo, .msg, .tab, .fab, .send, .conn-pill, .s-item, .card, .glass, .star-card, .option, .kv, .composer-box, .sheet .grab'
  for (const el of document.querySelectorAll(contentSel)) {
    if (!visible(el) || el.closest('.toasts')) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    // Inhalte in scrollbaren Containern duerfen ausserhalb liegen - geprueft wird dann der Container selbst.
    let p = el.parentElement, inScroll = false
    while (p && p !== document.body) { if (scrollable(p) && (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1)) { inScroll = true; break } p = p.parentElement }
    if (inScroll) {
      // Scroll-Container muss selbst im sichtbaren Bereich liegen und darf nicht horizontal ueberlaufen
      if (p.scrollWidth > p.clientWidth + 1 && !p.matches('pre, pre *, .md table, .step-out, .md pre')) out.push(`horizontal scrollbar: ${sel(p)} (${p.scrollWidth}>${p.clientWidth})`)
      continue
    }
    const tol = 1
    const bad = []
    if (r.left < ins.l - tol) bad.push(`links ${Math.round(r.left)}`)
    if (r.right > W - ins.r + tol) bad.push(`rechts ${Math.round(r.right)}>${W - ins.r}`)
    if (r.top < ins.t - tol) bad.push(`oben ${Math.round(r.top)}<${ins.t}`)
    if (r.bottom > H - ins.b + tol) bad.push(`unten ${Math.round(r.bottom)}>${H - ins.b}`)
    if (bad.length) out.push(`${sel(el)} "${(el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 30)}" ${bad.join(', ')}`)
    // Text, der ohne Ellipse abgeschnitten wird
    const s = getComputedStyle(el)
    if (s.overflowX === 'hidden' && s.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2 && !el.matches('.glass, .card, .s-item, .star-card, .tab')) out.push(`Text abgeschnitten: ${sel(el)}`)
  }
  // Canvas muss den Bildschirm fuellen (Three.js-Resize)
  for (const c of document.querySelectorAll('canvas')) {
    const r = c.getBoundingClientRect()
    if (Math.abs(r.width - c.parentElement.getBoundingClientRect().width) > 2) out.push(`Canvas-Breite falsch: ${Math.round(r.width)}`)
    if (c.width > 0 && Math.abs(c.width / r.width - c.height / r.height) > 0.05) out.push(`Canvas verzerrt (${c.width}x${c.height} fuer ${Math.round(r.width)}x${Math.round(r.height)})`)
  }
  return [...new Set(out)]
}

const server = await startServer()
const browser = await chromium.launch()
let total = 0
try {
  for (const v of VARIANTS) for (const [w, h] of VIEWPORTS) {
    const ins = insetsFor(w, h)
    for (const sc of SCREENS) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2.75, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })
      const page = await ctx.newPage()
      const errs = []
      page.on('pageerror', (e) => errs.push(String(e)))
      // Systemleisten simulieren (Android setzt env(safe-area-inset-*))
      await page.addInitScript(({ ins, font }) => {
        const css = `:root{--sat:${ins.t}px!important;--sab:${ins.b}px!important;--sal:${ins.l}px!important;--sar:${ins.r}px!important}` + (font !== 1 ? `html{--font-scale:${font}}` : '')
        const add = () => { const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st) }
        if (document.head) add(); else document.addEventListener('DOMContentLoaded', add)
        window.__fontScale = font
      }, { ins, font: v.font })
      await page.goto(BASE + sc.url)
      await page.waitForTimeout(sc.name.startsWith('koppeln') ? 700 : 1200)
      if (v.font !== 1) {
        // Android-Schriftskalierung (WebView textZoom) nachbilden: alle Schriftgroessen x Faktor
        await page.evaluate((f) => { const all = [...document.querySelectorAll('body, body *')]; const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize)); all.forEach((e, i) => { e.style.fontSize = sizes[i] * f + 'px' }) }, v.font)
        await page.waitForTimeout(150)
      }
      if (sc.click) { await page.click(sc.click); await page.waitForTimeout(500) }
      if (sc.scrollTo) { await page.evaluate((q) => document.querySelector(q)?.scrollIntoView({ block: 'start' }), sc.scrollTo); await page.waitForTimeout(300) }
      let kbH = 0
      if (sc.keyboard) {
        await page.focus(sc.keyboard)
        // Tastatur (resize-Modus): Fensterhoehe schrumpft um ~40 %, untere Systemleiste bleibt
        kbH = 0
        await page.setViewportSize({ width: w, height: Math.round(h * (w > h ? 0.45 : 0.58)) })
        await page.waitForTimeout(400)
      }
      if (sc.permission) {
        await page.fill('.composer textarea', 'Bitte die Tests ausfuehren')
        await page.click('.send')
        await page.waitForSelector('.sheet', { timeout: 15000 }).catch(() => errs.push('Freigabe-Sheet erschien nicht'))
        await page.waitForTimeout(700)
      }
      const found = [...errs, ...(await page.evaluate(inspect, { ins, kbH }))]
      const tag = `${v.name} ${w}x${h} ${sc.name}`
      if (found.length) { total += found.length; console.log(`FUND ${tag}`); for (const f of found) console.log('   - ' + f) }
      if (SHOTS && (v.font === 1 || [360, 320].includes(w))) await page.screenshot({ path: join(SHOTS, `${v.name}-${w}x${h}-${sc.name}.png`) })
      await ctx.close()
    }
  }
} finally {
  await browser.close()
  server.kill()
}
console.log(total ? `\n${total} Funde.` : '\nClip-Check: 0 Funde.')
process.exit(total ? 1 : 0)
