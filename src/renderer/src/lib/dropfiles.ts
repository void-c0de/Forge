// Welle 14 Teil 3: Textdateien ins Eingabefeld ziehen oder einfuegen - reine Hilfsfunktionen (ohne DOM, getestet in
// test/welle14c-ui.test.tsx). Dateien mit Pfad werden wie das Buero-Klammer-Symbol angehaengt (Main liest sie, Binaerdateien werden
// abgelehnt); ohne Pfad (z. B. aus dem Browser gezogen) kommt der Text als Block ins Eingabefeld.
import { isWindows } from '../../../core/platform'
import { ATTACHMENT_MAX_CHARS } from '../../../core/types'

/** Dateiendungen, die keine Textdateien sind (Bilder, Archive, Programme, Medien, Schriften). */
const BINARY_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|heic|avif|psd|pdf|zip|7z|rar|gz|tgz|bz2|xz|zst|tar|exe|dll|so|dylib|o|obj|a|lib|bin|class|jar|wasm|pyc|mp3|mp4|m4a|wav|flac|ogg|mov|avi|mkv|webm|woff2?|ttf|otf|eot|sqlite|db|docx?|xlsx?|pptx?|odt|ods)$/i

/**
 * Endungen, die sicher Text sind - der MIME-Typ des Systems zaehlt dann nicht. Windows meldet .ts (TypeScript) oft als
 * "video/vnd.dlna.mpeg-tts", Linux als "video/mp2t"; .svg ist "image/svg+xml", aber Text. (Main prueft den Inhalt ohnehin auf NUL-Bytes.)
 */
const TEXT_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|json|jsonc|md|markdown|txt|log|csv|tsv|html?|xhtml|css|scss|sass|less|svg|xml|ya?ml|toml|ini|cfg|conf|env|sh|bash|zsh|ps1|bat|cmd|py|pyi|rb|php|pl|lua|go|rs|java|kt|kts|swift|c|h|cc|cpp|cxx|hpp|hh|hxx|cs|fs|m|mm|r|sql|graphql|gql|proto|vue|svelte|astro|tex|rst|adoc|diff|patch|gradle|cmake|mk|dockerfile|gitignore|editorconfig|lock)$/i

/** Binaerdatei nach Name/MIME-Typ? (Bilder nimmt planDrop nur bei Modellen mit Bildverstaendnis an.) Bekannte Text-Endungen gelten nie als binaer. */
export function isBinaryFile(name: string, type = ''): boolean {
  if (BINARY_EXT.test(name)) return true
  if (TEXT_EXT.test(name) || /^text\//.test(type)) return false
  return /^(image|audio|video)\//.test(type) || type === 'application/pdf' || type === 'application/zip'
}

/** file://-Adresse -> lokaler Pfad (Windows: file:///C:/a%20b.txt -> C:\a b.txt). null = keine file-Adresse. */
export function fileUriToPath(uri: string, win = isWindows()): string | null {
  const u = uri.trim()
  if (!/^file:\/\//i.test(u)) return null
  let rest = u.replace(/^file:\/\//i, '')
  // file://host/pfad (UNC unter Windows) bzw. file:///pfad
  let host = ''
  if (!rest.startsWith('/')) { const i = rest.indexOf('/'); host = i < 0 ? rest : rest.slice(0, i); rest = i < 0 ? '' : rest.slice(i) }
  let path: string
  try {
    path = decodeURIComponent(rest)
  } catch {
    return null
  }
  if (!path) return null
  if (win) {
    if (host && host.toLowerCase() !== 'localhost') return `\\\\${host}${path.replace(/\//g, '\\')}`
    if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1)
    return path.replace(/\//g, '\\')
  }
  return path
}

/** Zwischenablage mit kopierten Dateien als Text (text/uri-list bzw. GNOME "x-special/nautilus-clipboard\ncopy\nfile://…").
 *  Liefert die Pfade; null = der Text ist nicht nur eine Liste von file://-Adressen (dann normal als Text einfuegen). */
export function parseFileUriList(text: string, win = isWindows()): string[] | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  const body = lines.filter((l) => !/^(x-special\/[\w-]+|copy|cut)$/i.test(l))
  if (!body.length) return null
  const out: string[] = []
  for (const l of body) {
    const p = fileUriToPath(l, win)
    if (!p) return null
    out.push(p)
  }
  return out.length ? out : null
}

/** Code-Zaun, der laenger ist als jede Backtick-Folge im Inhalt (wie agent.ts attachmentFence). */
export function fenceFor(content: string): string {
  let max = 2
  for (const m of content.matchAll(/`+/g)) max = Math.max(max, m[0].length)
  return '`'.repeat(max + 1)
}

/** Textblock fuer eine Datei ohne Pfad (Inhalt direkt im Eingabefeld). */
export function inlineFileBlock(name: string, content: string): string {
  const ext = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
  const body = content.replace(/\r\n/g, '\n').replace(/\n+$/, '')
  const f = fenceFor(body)
  return `Datei ${name}:\n${f}${ext}\n${body}\n${f}`
}

export interface DroppedFile { name: string; path: string; size: number; type: string; isDir?: boolean }
export interface DropPlan {
  attach: string[] // absolute Pfade -> Anhaenge (Main liest den Text bzw. speichert das Bild)
  inline: number[] // Indizes der Dateien ohne Pfad -> Text ins Eingabefeld
  images: number[] // Welle 31: Indizes der Bilder ohne Pfad (Zwischenablage, Browser) -> ueber attachments:saveImage speichern
  rejected: { name: string; reason: string }[]
}

/** Welle 31: Bild, das Forge an ein Modell mit Bildverstaendnis senden kann (png, jpg, gif, webp). */
export function isSendableImage(name: string, type = ''): boolean {
  return /\.(png|jpe?g|gif|webp)$/i.test(name) || /^image\/(png|jpeg|gif|webp)$/i.test(type)
}
/** Welle 31: Ablehnungsgrund fuer Bilder bei einem Modell ohne Bildverstaendnis. */
export const NO_VISION_REASON = 'aktuelles Modell versteht keine Bilder'
/** Nur Dateien, kein Text: der Auftrag braucht trotzdem einen Satz (derselbe wie am Handy). */
export function anhangSatz(pfade: readonly string[]): string {
  if (!pfade.length) return ''
  const wort = pfade.every((p) => isSendableImage(p)) ? ['das Bild', 'die Bilder'] : ['die Datei', 'die Dateien']
  return `Sieh dir ${wort[pfade.length > 1 ? 1 : 0]} an.`
}
const isImageLike = (f: Pick<DroppedFile, 'name' | 'type'>): boolean => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name)

/** Was mit gezogenen/eingefuegten Dateien passiert. vision = das aktuelle Modell versteht Bilder (Welle 31). */
export function planDrop(files: DroppedFile[], maxInlineChars = ATTACHMENT_MAX_CHARS, vision = false): DropPlan {
  const plan: DropPlan = { attach: [], inline: [], images: [], rejected: [] }
  files.forEach((f, i) => {
    if (f.isDir) { plan.rejected.push({ name: f.name, reason: 'Ordner können nicht angehängt werden (einzelne Dateien ziehen oder „@“ im Text nutzen)' }); return }
    if (vision && isSendableImage(f.name, f.type)) {
      if (f.size > 10 * 1024 * 1024) { plan.rejected.push({ name: f.name, reason: 'Bild zu groß (höchstens 10 MB)' }); return }
      if (f.path) { if (!plan.attach.includes(f.path)) plan.attach.push(f.path) } else plan.images.push(i)
      return
    }
    if (isBinaryFile(f.name, f.type)) { plan.rejected.push({ name: f.name, reason: isImageLike(f) ? (vision ? 'Bildformat nicht unterstützt (png, jpg, gif, webp)' : NO_VISION_REASON) : 'keine Textdatei' }); return }
    if (f.path) { if (!plan.attach.includes(f.path)) plan.attach.push(f.path); return }
    if (f.size > maxInlineChars * 4) { plan.rejected.push({ name: f.name, reason: 'zu groß zum Einfügen' }); return }
    plan.inline.push(i)
  })
  return plan
}

/** Neue Anhaenge an die vorhandenen haengen (ohne Dubletten, hoechstens max). overflow = weggelassen. */
export function mergeAttachmentPaths(cur: string[], add: string[], max: number): { next: string[]; overflow: number } {
  const all = [...cur, ...add.filter((p, i) => !cur.includes(p) && add.indexOf(p) === i)]
  return { next: all.slice(0, max), overflow: Math.max(0, all.length - max) }
}

/** Text an der Cursorposition einfuegen (mit Leerzeile davor/danach, wenn noetig). */
export function insertAt(text: string, caret: number, block: string): { text: string; caret: number } {
  const at = Math.max(0, Math.min(caret, text.length))
  const before = text.slice(0, at)
  const after = text.slice(at)
  const pre = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : ''
  const post = after && !after.startsWith('\n') ? '\n\n' : ''
  const next = before + pre + block + post + after
  return { text: next, caret: (before + pre + block).length }
}

/**
 * Pruefung Welle 15: mehrere Textbloecke an derselben Cursorposition einfuegen - in der gegebenen Reihenfolge. Vorher wurde jede
 * Datei einzeln an der (noch alten) Cursorposition des Feldes eingefuegt: die zweite landete VOR der ersten (umgekehrte Reihenfolge).
 */
export function insertBlocks(text: string, caret: number, blocks: string[]): { text: string; caret: number } {
  let r = { text, caret: Math.max(0, Math.min(caret, text.length)) }
  for (const b of blocks) r = insertAt(r.text, r.caret, b)
  return r
}
