// „Zeigen und ändern“: aus den Angaben der Seite die Quelldatei im Projekt machen. Die Seite ist fremd - zaehlen tun nur vorhandene Dateien
// in den Ordnern des Chats. Reihenfolge: was das Rahmenwerk sagt (React, Vue, Svelte, Attribute), die HTML-Datei selbst (auch eine
// eingebettete), sonst die Suche nach Text, id und Klasse. Ohne Electron (test/w74-vorschau-quelle.test.ts).
import { existsSync, readFileSync, statSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { SourceMap } from 'node:module'
import { isAbsolute, join } from 'node:path'
import type { SeitenNotiz, SeitenQuelle, VorschauZiel } from '../core/vorschau-types'
import { kannSeiteSein } from './preview-geheim'
import { zeileIn } from './preview-seiten'

export interface Fundort { datei: string; zeile?: number; /** false = nur ungefaehr */ sicher: boolean }
export interface Umfeld {
  /** Ordner des Chats, Hauptordner zuerst */
  ordner: readonly string[]
  /** Darf Forge diese Datei lesen? Liefert den echten Pfad. */
  lesbar(abs: string): string | null
  ziel: VorschauZiel | null
  /** Datei hinter einer Adresse der Vorschau (forge-seite://) */
  seitenDatei(url: string): string | null
  /** Antwort des Entwicklungsservers als Text; null = geht nicht */
  hole(url: string): Promise<string | null>
}
type Stelle = Pick<SeitenNotiz, 'info' | 't' | 'tag' | 'ort'>

const UNTER = ['web', 'frontend', 'client', 'app', 'ui', 'site', 'www']
const OFFEN = ['', 'public', 'src', 'static', 'dist', 'build']
const BAUSTEIN = /\.[cm]?[jt]sx?$/i
const TEXTE = /\.(html?|[cm]?[jt]sx?|vue|svelte|astro|mdx?|php|twig|hbs|ejs|njk|erb|liquid)$/i
const OHNE = /^(node_modules|dist|build|out|coverage|target|vendor|__pycache__|\..*)$/i
const herkunft = (url: string): string => { try { return new URL(url).origin.replace('127.0.0.1', 'localhost').replace('[::1]', 'localhost') } catch { return '' } }

function datei(u: Umfeld, abs: string): string | null {
  if (!isAbsolute(abs)) return null
  const p = u.lesbar(abs)
  try { return p && existsSync(p) && statSync(p).isFile() ? p : null } catch { return null }
}
const inhalt = (abs: string): string => { try { return statSync(abs).size < 1e6 ? readFileSync(abs, 'utf8') : '' } catch { return '' } }

/** Pfad aus der Seite („src/App.vue“, „/src/App.jsx“, „C:/…/App.tsx“, „file:///…“) -> Datei im Projekt, aus der eine Seite werden kann. */
export function imProjekt(u: Umfeld, roh: string): string | null {
  const p = roh.replace(/^file:\/\/(?=\/)/, '').replace(/^\/@fs(?=\/)/, '').replace(/^\/(?=[A-Za-z]:)/, '').replace(/[?#].*$/, '')
  // Zwischenspeicher und Pakete sind nie die Quelle, auch wenn sie im Projektordner liegen
  if (!p || p.includes('\0') || /(^|[\\/])(node_modules|\.vite|\.next|\.svelte-kit|\.nuxt)[\\/]/.test(p)) return null
  const rel = p.replace(/^[/\\]+/, '')
  for (const o of [p, ...u.ordner.flatMap((f) => [join(f, rel), ...UNTER.map((d) => join(f, d, rel))])]) { const d = datei(u, o); if (d && kannSeiteSein(u.ordner, d)) return d }
  return null
}

/** Antwort bis zu dieser Groesse; null = groesser (auch wenn sie es nicht ankuendigt oder nie aufhoert). */
export async function liesHoechstens(r: Response, max: number): Promise<string | null> {
  const teile: Uint8Array[] = []
  let n = 0
  for await (const t of (r.body ?? []) as unknown as AsyncIterable<Uint8Array>) { n += t.length; if (n > max) return null; teile.push(t) } // Verlassen der Schleife bricht die Antwort ab
  return Buffer.concat(teile).toString('utf8')
}

/** Die letzte Zuordnung im Skript. Das Skript ist fremd: von hinten gesucht, wenige Versuche, jeder mit fester Laenge - nie quadratisch. */
function letzteKarte(code: string): string | null {
  const wort = 'sourceMappingURL=data:application/json'
  for (let i = code.lastIndexOf(wort), n = 0; i >= 4 && n < 50; i = code.lastIndexOf(wort, i - 1), n++) {
    if (!/^\/[/*]# $/.test(code.slice(i - 4, i))) continue
    const kopf = /^[^,\n]{0,100};base64,/.exec(code.slice(i + wort.length, i + wort.length + 120))
    const ab = i + wort.length + (kopf?.[0].length ?? 0)
    const ende = /[^A-Za-z0-9+/=]|$/g
    ende.lastIndex = ab
    const bis = kopf ? ende.exec(code)!.index : ab
    if (bis > ab) return code.slice(ab, bis)
  }
  return null
}
/** Stelle im ausgelieferten Skript -> Zeile in der Quelldatei, ueber die Zuordnung, die der Entwicklungsserver mitliefert. */
export function originalZeile(code: string, zeile: number, spalte: number): number | null {
  const karte = letzteKarte(code)
  if (!karte) return null
  try {
    const e = new SourceMap(JSON.parse(Buffer.from(karte, 'base64').toString('utf8')) as never).findEntry(zeile - 1, spalte - 1)
    return 'originalLine' in e && Number.isInteger(e.originalLine) ? e.originalLine + 1 : null
  } catch { return null }
}

async function vomRahmenwerk(u: Umfeld, n: Stelle, q: SeitenQuelle): Promise<Fundort | undefined> {
  const dateien = [q.datei, ...(q.weitere ?? [])].map((d) => imProjekt(u, d)).filter((d): d is string => !!d)
  const erste = dateien[0]
  if (!erste) return undefined
  const suche = (d: string): number | null => zeileIn(inhalt(d), n.info ?? {}, n.t, n.tag)
  let zeile = q.zeile
  // nur beim Server der Vorschau selbst nachfragen: die Adresse stammt aus der Seite
  if (!zeile && q.gebaut && u.ziel?.art === 'server' && herkunft(q.gebaut.url) === herkunft(u.ziel.url)) {
    const code = await u.hole(q.gebaut.url)
    zeile = (code && originalZeile(code, q.gebaut.zeile, q.gebaut.spalte)) || undefined
  }
  if (zeile && inhalt(erste).split('\n').length < zeile) zeile = undefined // passt nicht zur Datei
  if (zeile && !q.nah) return { datei: erste, zeile, sicher: true }
  for (const d of dateien) { const z = suche(d); if (z) return { datei: d, zeile: z, sicher: true } }
  return { datei: erste, ...(zeile ? { zeile } : {}), sicher: false }
}

/** Textdateien des Projekts, in denen eine Seite stehen kann (flach zuerst, begrenzt). */
async function texte(ordner: readonly string[], welche: RegExp, max = 1500): Promise<string[]> {
  const out: string[] = []
  let ebene = [...ordner]
  for (let t = 0; t < 10 && ebene.length && out.length < max; t++) {
    const naechste: string[] = []
    for (const dir of ebene) {
      for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (e.isDirectory()) { if (!OHNE.test(e.name)) naechste.push(join(dir, e.name)) } else if (e.isFile() && welche.test(e.name) && !/\.(test|spec|stories|d)\.[a-z]+$/i.test(e.name)) out.push(join(dir, e.name))
      }
    }
    ebene = naechste
  }
  return out.slice(0, max)
}
const lies = async (p: string): Promise<string> => { const t = await readFile(p, 'utf8').catch(() => ''); return t.length < 400_000 ? t : '' }

/** React 19.0 verraet nur den Namen des Bausteins: die Datei, in der er entsteht. */
async function nachName(u: Umfeld, n: Stelle, name: string): Promise<Fundort | undefined> {
  if (!/^[A-Za-z_$][\w$]{0,79}$/.test(name)) return undefined
  const re = new RegExp(`\\b(?:function|const|let|var|class)\\s+${name.replace(/\$/g, '\\$')}\\b`)
  const treffer: { p: string; zeile: number | null }[] = []
  for (const p of await texte(u.ordner, BAUSTEIN)) {
    const t = await lies(p)
    if (re.test(t)) treffer.push({ p, zeile: zeileIn(t, n.info ?? {}, n.t, n.tag) })
  }
  const mit = treffer.filter((x) => x.zeile)
  const eine = mit.length === 1 ? mit[0] : treffer.length === 1 ? treffer[0] : undefined
  const d = eine && datei(u, eine.p)
  return d ? { datei: d, ...(eine.zeile ? { zeile: eine.zeile } : {}), sicher: !!eine.zeile } : undefined
}

/** HTML-Datei hinter der Seite bzw. dem Rahmen: eigene Seiten immer, bei einem Server nur, wenn die Stelle wirklich darin steht. */
function vonDerSeite(u: Umfeld, n: Stelle): Fundort | undefined {
  if (!u.ziel) return undefined
  let url = ''
  try { url = new URL(n.info?.rahmen ?? n.ort, u.ziel.url).toString() } catch { return undefined }
  if (u.ziel.art === 'seite') {
    const p = u.seitenDatei(url) ?? (n.info?.rahmen ? null : u.ziel.pfad ?? null)
    const d = p && datei(u, p)
    if (!d) return undefined
    const zeile = zeileIn(inhalt(d), n.info ?? {}, n.t, n.tag)
    return { datei: d, ...(zeile ? { zeile } : {}), sicher: !!zeile }
  }
  if (herkunft(url) !== herkunft(u.ziel.url)) return undefined
  let pfad = '/'
  try { pfad = decodeURIComponent(new URL(url).pathname) } catch { return undefined }
  const rel = pfad.replace(/^\/+/, '')
  if (rel.split('/').includes('..')) return undefined
  for (const f of u.ordner) for (const o of OFFEN) for (const x of rel ? [rel, join(rel, 'index.html'), `${rel}.html`] : ['index.html']) {
    if (!/\.html?$/i.test(x)) continue
    const d = datei(u, join(f, o, x))
    const zeile = d && zeileIn(inhalt(d), n.info ?? {}, n.t)
    if (d && zeile) return { datei: d, zeile, sicher: true }
  }
  return undefined
}

/** Letzter Weg: Text, id oder Klasse steht in genau einer Datei des Projekts. */
async function gesucht(u: Umfeld, n: Stelle): Promise<Fundort | undefined> {
  const treffer: { p: string; zeile: number }[] = []
  for (const p of await texte(u.ordner, TEXTE)) {
    const zeile = zeileIn(await lies(p), n.info ?? {}, n.t)
    if (zeile) treffer.push({ p, zeile })
    if (treffer.length > 1) return undefined
  }
  const d = treffer[0] && datei(u, treffer[0].p)
  return d ? { datei: d, zeile: treffer[0]!.zeile, sicher: false } : undefined
}

export async function findeQuelle(u: Umfeld, n: Stelle): Promise<Fundort | undefined> {
  const q = n.info?.quelle
  return (q?.datei ? await vomRahmenwerk(u, n, q) : undefined) ?? (q?.name ? await nachName(u, n, q.name) : undefined) ?? vonDerSeite(u, n) ?? (await gesucht(u, n))
}
