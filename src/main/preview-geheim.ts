// Was die Vorschau von den Dateien eines Projekts nie anfasst oder nennt: Geheimnisse (Zeitleiste, preview-befehle.ts) und alles, woraus keine Seite
// wird („Quelle“ einer Notiz, preview-quelle.ts). Den Pfad der Quelle nennt die Seite selbst, und er geht als Hinweis an das Modell: eine Seite
// koennte es sonst zu .env oder .git/config schicken. Ohne Electron.
import { realpathSync } from 'node:fs'
import { basename, isAbsolute, relative } from 'node:path'

/** Dateinamen, hinter denen Kennwoerter und Schluessel stecken. */
export const GEHEIM = /^\.env(\..*)?$|\.(pem|key|pfx|p12|kdbx)$|^id_(rsa|ed25519|ecdsa)/i

/** Daraus entstehen Seiten: HTML und Vorlagen, Bausteine und Skripte, geschriebene Seiten. */
const SEITE = /\.(html?|xhtml|svg|[cm]?[jt]sx?|vue|svelte|astro|marko|riot|mdx?|markdown|php|phtml|twig|hbs|handlebars|mustache|ejs|eta|njk|jinja2?|j2|liquid|erb|haml|slim|pug|jade|cshtml|razor|jsp|ftl|gohtml|tmpl|templ|heex|eex|leex|coffee|cljs|elm|res)$/i
/** Versteckte Ordner, in denen Bausteine der Seite liegen; alle anderen (.git, .ssh, .vscode …) gehoeren nie dazu. */
const DOCH = /^\.(vitepress|vuepress|storybook|dumi)$/i

const echt = (p: string): string => { try { return realpathSync(p) } catch { return p } }
/** Kann diese vorhandene Datei die Quelle einer Seite sein? Gezaehlt wird ab dem Ordner des Chats: der selbst darf in einem versteckten liegen. */
export function kannSeiteSein(ordner: readonly string[], abs: string): boolean {
  const name = basename(abs)
  if (!SEITE.test(name) || GEHEIM.test(name)) return false
  const rel = ordner.flatMap((o) => [o, echt(o)]).map((o) => relative(o, abs)).find((r) => r && !isAbsolute(r) && r.split(/[\\/]/)[0] !== '..') ?? name
  const teile = rel.split(/[\\/]/)
  return !teile.some((t, i) => t.startsWith('.') && !(i < teile.length - 1 && DOCH.test(t)))
}
