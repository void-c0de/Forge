// Vorschau: HTML-Dateien des Projekts ueber das eigene Schema forge-seite:// ausliefern. Kein Netz, kein Port - nur die Vorschau-Sitzung
// kann diese Adressen lesen. Jede Adresse traegt ein Zufallswort, das fuer genau einen Ordner (und einen Stand der Zeitleiste) steht.
// Rein, ohne Electron (test/w74-vorschau-seiten.test.ts); das Anmelden steht in preview-guard.ts.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { SEITE_SCHEMA } from '../core/vorschau-types'

const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', xhtml: 'application/xhtml+xml', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', map: 'application/json; charset=utf-8', webmanifest: 'application/manifest+json', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', xml: 'text/xml; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', wasm: 'application/wasm', glb: 'model/gltf-binary', gltf: 'model/gltf+json', pdf: 'application/pdf'
}
export const SEITE_MAX_BYTES = 200 * 1024 * 1024

interface Wurzel {
  root: string
  /** Ordner der geoeffneten Seite: "/stil.css" meint oft den Ordner der Seite, nicht den des Projekts */
  heim: string
  /** Zeitleiste: Pfad in root ('/') -> Datei mit dem damaligen Inhalt, null = gab es damals nicht */
  damals?: ReadonlyMap<string, string | null>
}
export interface Antwort { status: number; mime: string; body: Buffer; extra?: Record<string, string>; abs?: string }

/** Versteckte Dateien (.env, .git …) liefert die Vorschau nie aus. */
const versteckt = (rel: string): boolean => rel.split('/').some((t) => t.startsWith('.') && t !== '.well-known')
const drin = (root: string, abs: string): boolean => { const r = relative(root, abs); return r === '' || (!isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep)) }
/** Kurznamen von Windows (GIT~1 ist .git) loest nur .native auf; auf manchen virtuellen Laufwerken geht das nicht. */
const echterPfad = (p: string): string => { try { return realpathSync.native(p) } catch { return realpathSync(p) } }
/** Verknuepfungen und Kurznamen zaehlen mit ihrem Ziel: nichts von ausserhalb des Ordners, nichts Verstecktes. Pakete von pnpm liegen immer so. */
function echtErlaubt(root: string, abs: string): boolean {
  const [r, a] = [echterPfad(root), echterPfad(abs)]
  return drin(r, a) && !versteckt(relative(r, a).split(sep).join('/').replace(/(^|\/)node_modules\/\.pnpm(?=\/)/g, '$1node_modules'))
}

export class SeitenServer {
  private wurzeln = new Map<string, Wurzel>()
  private token = new Map<string, string>()
  /** wird bei jeder ausgelieferten Datei gerufen (Beobachten fuer das Neuladen) */
  onGeliefert: (token: string, abs: string) => void = () => undefined

  kennt = (token: string): boolean => this.wurzeln.has(token)

  /** Adresse einer HTML-Datei. Derselbe Ordner behaelt sein Zufallswort (Speicher der Seite bleibt beim Neuladen erhalten). */
  adresse(root: string, datei: string, stand?: { key: string; damals: ReadonlyMap<string, string | null> }): string {
    const wurzel = resolve(root)
    const abs = resolve(datei)
    const key = `${wurzel}|${dirname(abs)}|${stand?.key ?? ''}`
    let t = this.token.get(key)
    if (!t) { t = `s${randomBytes(9).toString('hex')}`; this.token.set(key, t) }
    this.wurzeln.set(t, { root: wurzel, heim: dirname(abs), ...(stand ? { damals: stand.damals } : {}) })
    return `${SEITE_SCHEMA}://${t}/${relative(wurzel, abs).split(sep).map(encodeURIComponent).join('/')}`
  }
  /** Datei hinter einer Adresse (fuer „Im Browser öffnen“ und Quellangaben); null = unbekannt bzw. nicht erlaubt. */
  datei(url: string): string | null {
    const z = this.ziel(url)
    return z && 'abs' in z ? z.abs : null
  }

  private ziel(url: string): { abs: string; rel: string; w: Wurzel; token: string } | { fehler: number } | null {
    let u: URL
    try { u = new URL(url) } catch { return null }
    const w = this.wurzeln.get(u.hostname)
    if (u.protocol !== `${SEITE_SCHEMA}:` || !w) return null
    let rel: string
    try { rel = decodeURIComponent(u.pathname) } catch { return { fehler: 400 } }
    rel = rel.replace(/^\/+/, '')
    if (rel.includes('\0') || rel.includes('\\') || /^[a-zA-Z]:/.test(rel) || rel.split('/').includes('..')) return { fehler: 403 }
    if (versteckt(rel)) return { fehler: 403 }
    for (const basis of w.heim === w.root ? [w.root] : [w.root, w.heim]) {
      let abs = resolve(basis, rel)
      if (!drin(w.root, abs)) return { fehler: 403 }
      if (existsSync(abs) && statSync(abs).isDirectory()) abs = join(abs, 'index.html')
      const r = relative(w.root, abs).split(sep).join('/')
      try { if (existsSync(abs) && !echtErlaubt(w.root, abs)) return { fehler: 403 } } catch { return { fehler: 404 } }
      if (w.damals?.has(r) ? w.damals.get(r) !== null : existsSync(abs)) return { abs, rel: r, w, token: u.hostname }
      if (w.damals?.get(r) === null) return { fehler: 404 }
      if (!w.damals) this.onGeliefert(u.hostname, abs) // fehlt noch: sobald die Datei da ist, laedt die Seite neu
    }
    return { fehler: 404 }
  }

  liefere(url: string, range?: string | null): Antwort {
    const nein = (status: number, text: string): Antwort => ({ status, mime: 'text/plain; charset=utf-8', body: Buffer.from(text) })
    const z = this.ziel(url)
    if (!z) return nein(404, 'Unbekannte Adresse')
    if ('fehler' in z) return z.fehler === 404 ? nein(404, 'Diese Datei gibt es nicht') : nein(z.fehler, 'Nicht erlaubt')
    const damals = z.w.damals?.get(z.rel)
    try {
      if (!damals) {
        const st = statSync(z.abs)
        if (!st.isFile() || st.size > SEITE_MAX_BYTES) return nein(404, 'Diese Datei gibt es nicht')
        this.onGeliefert(z.token, z.abs)
      }
      const body = readFileSync(damals ?? z.abs)
      const mime = MIME[extname(z.rel).slice(1).toLowerCase()] ?? 'application/octet-stream'
      const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? '')
      if (m && (m[1] || m[2])) { // Video und Ton spulen
        const von = m[1] ? Number(m[1]) : Math.max(0, body.length - Number(m[2]))
        const bis = m[1] && m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1
        if (von > bis) return { ...nein(416, ''), extra: { 'Content-Range': `bytes */${body.length}` } }
        return { status: 206, mime, body: body.subarray(von, bis + 1), extra: { 'Content-Range': `bytes ${von}-${bis}/${body.length}`, 'Accept-Ranges': 'bytes' }, abs: z.abs }
      }
      return { status: 200, mime, body, extra: { 'Accept-Ranges': 'bytes' }, abs: z.abs }
    } catch {
      return nein(404, 'Diese Datei gibt es nicht')
    }
  }
}

/** HTML-Grundgeruest eines Baukastens (Vite, Vue, Svelte …): ohne Entwicklungsserver bliebe die Seite leer. */
export function brauchtServer(html: string): boolean {
  return /<script\b[^>]*\bsrc\s*=\s*["']?[^"'>\s]+\.(tsx?|jsx|vue|svelte)\b/i.test(html) || /%(PUBLIC_URL|sveltekit\.[a-z]+)%/.test(html)
}
/** Test- und Prüfberichte sind keine Seiten, die man bauen wollte. */
export const istSeite = (rel: string): boolean => /\.html?$/i.test(rel) && !/(^|\/)(node_modules|coverage|playwright-report|test-results|\.[^/]+)(\/|$)/i.test(rel.replace(/\\/g, '/'))

/** HTML-Dateien eines Ordners fuer die Auswahl im leeren Reiter: flach zuerst, hoechstens drei Ebenen und max Treffer. */
export function findeSeiten(root: string, max = 6): string[] {
  const out: string[] = []
  let ebene = [root]
  let gelesen = 0
  for (let tiefe = 0; tiefe < 3 && ebene.length && out.length < max; tiefe++) {
    const naechste: string[] = []
    for (const dir of ebene) {
      if (++gelesen > 200) break
      try {
        for (const d of readdirSync(dir, { withFileTypes: true })) {
          if (d.name.startsWith('.') || d.name === 'node_modules') continue
          if (d.isDirectory()) naechste.push(join(dir, d.name))
          else if (istSeite(d.name)) out.push(join(dir, d.name))
        }
      } catch { /* nicht lesbar */ }
    }
    ebene = naechste
  }
  return out.filter((p) => istSeite(relative(root, p))).sort((a, b) => Number(basename(b).toLowerCase() === 'index.html') - Number(basename(a).toLowerCase() === 'index.html')).slice(0, max)
}

const SERVER_RE = /\bhttps?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})(\/[^\s"'<>)\]]*)?/gi
/** Adressen von Servern in der Ausgabe eines Befehls; 0.0.0.0 und [::] heissen „dieser PC“. */
export function serverAdressen(ausgabe: string): string[] {
  const out: string[] = []
  // eslint-disable-next-line no-control-regex
  for (const m of ausgabe.replace(/\x1b\[[0-9;]*m/g, '').matchAll(SERVER_RE)) {
    const port = Number(m[2])
    if (port < 80 || port > 65535) continue
    const host = m[1]!.toLowerCase() === '127.0.0.1' ? '127.0.0.1' : m[1] === '[::1]' ? '[::1]' : 'localhost'
    const pfad = (m[3] ?? '/').replace(/[.,;:]+$/, '')
    const u = `${/^https/i.test(m[0]) ? 'https' : 'http'}://${host}:${port}${pfad || '/'}`
    if (!out.includes(u)) out.push(u)
  }
  return out
}

/**
 * Eingabe in der Adresszeile verstehen: "5173", "localhost:3000/x", "http://127.0.0.1:8000", "seite/index.html".
 * extern = eine Adresse ausserhalb dieses PCs (wird nie geladen, nur im Browser angeboten).
 */
export function liesAdresse(roh: string): { server: string } | { datei: string } | { extern: string } | null {
  const t = roh.trim()
  if (!t || t.length > 2000) return null
  if (/^\d{2,5}$/.test(t)) return { server: `http://localhost:${t}/` }
  if (/^https?:\/\//i.test(t) || /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(:\d{1,5})?([/?#]|$)/i.test(t)) {
    try {
      const u = new URL(/^https?:/i.test(t) ? t : `http://${t}`)
      if (u.hostname === '0.0.0.0') u.hostname = 'localhost'
      const h = u.hostname.replace(/^\[|\]$/g, '')
      const lokal = h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127\./.test(h)
      if (u.username || u.password) return null
      return lokal ? { server: u.toString() } : { extern: u.toString() }
    } catch { return null }
  }
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(t)) return null
  if (/\.html?([?#].*)?$/i.test(t)) return { datei: t.replace(/[?#].*$/, '') }
  if (/^[\w-]+(\.[\w-]+)+([/:?#]|$)/.test(t)) { try { return { extern: new URL(`https://${t}`).toString() } } catch { return null } }
  return null
}
export const kurzeAdresse = (url: string): string => { try { const u = new URL(url); return `${u.host}${u.pathname === '/' ? '' : u.pathname}${u.search}${u.hash}` } catch { return url } }

/**
 * Zeile einer Stelle in einer einfachen HTML-Datei: nach id, sichtbarem Text (auch wenn Auszeichnungen dazwischen stehen), Klasse, zuletzt
 * nach einem Element, das nur einmal vorkommt. null = steht so nicht darin (z. B. erst per Skript erzeugt).
 */
export function zeileIn(html: string, i: { id?: string; klasse?: string; text?: string }, anfang?: string, tag?: string): number | null {
  const nr = (at: number): number => html.slice(0, at).split('\n').length
  const einmal = (re: RegExp): number | null => { const m = [...html.matchAll(re)]; return m.length === 1 ? nr(m[0]!.index) : null }
  const roh = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (i.id) { const z = einmal(new RegExp(`\\bid\\s*=\\s*["']?${roh(i.id)}["'\\s>]`, 'g')); if (z) return z }
  const worte = (anfang ?? i.text ?? '').replace(/…$/, '').trim().split(/\s+/).filter(Boolean)
  for (const n of [8, 4, 2]) {
    const w = worte.slice(0, n)
    if (w.join('').length < 3) break
    const z = einmal(new RegExp(w.map(roh).join('(?:\\s|&nbsp;|<[^>]{0,200}>)*'), 'g'))
    if (z) return z
    if (worte.length <= n / 2) break
  }
  const k = i.klasse?.split(/\s+/)[0]
  if (k) { const z = einmal(new RegExp(`class(?:Name)?\\s*=\\s*["'][^"']*(?<![\\w-])${roh(k)}(?![\\w-])`, 'g')); if (z) return z }
  return tag && /^[A-Za-z][\w-]*$/.test(tag) ? einmal(new RegExp(`<${tag}\\b`, 'gi')) : null
}
