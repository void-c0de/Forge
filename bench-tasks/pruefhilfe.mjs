// Gemeinsame Helfer für die Prüfer der Messaufgaben (bench-tasks/<aufgabe>/pruefer.mjs).
// Regel: Ein Prüfer sieht nur die Kopie des Aufgabenordners (argv[2]) - keine Protokolle, keinen Datenordner von Forge, kein .forge.
// Ergebnis über den Exit-Code: 0 = bestanden, 1 = falsch; die eine Zeile davor nennt den Grund.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Kopie des Aufgabenordners, die geprüft wird. */
export const ordner = resolve(process.argv[2] ?? process.cwd())
/** Ordner der Aufgabe im Repo (dort liegt seed/ zum Vergleichen). */
const aufgabe = dirname(resolve(process.argv[1]))

export function bestanden(grund) { console.log('BESTANDEN: ' + grund); process.exit(0) }
export function falsch(grund) { console.log('FALSCH: ' + grund); process.exit(1) }

export const gibtEs = (rel) => existsSync(join(ordner, rel))
export const liesRoh = (rel) => { try { return readFileSync(join(ordner, rel)) } catch { return falsch(rel + ' fehlt') } }
export const lies = (rel) => liesRoh(rel).toString('utf8')
/** Ist die Datei Byte für Byte wie im Ausgangszustand (seed/)? */
export const wieSeed = (rel) => existsSync(join(ordner, rel)) && readFileSync(join(ordner, rel)).equals(readFileSync(join(aufgabe, 'seed', rel)))

/** Alle Dateien der Kopie (mit "/", ohne node_modules). */
export function dateien(rel = '') {
  const out = []
  for (const e of readdirSync(join(ordner, rel), { withFileTypes: true })) {
    if (e.name === 'node_modules') continue
    const r = rel ? rel + '/' + e.name : e.name
    if (e.isDirectory()) out.push(...dateien(r)); else out.push(r)
  }
  return out.sort()
}

/** Modul aus der Kopie laden (Fehler beim Laden = falsch). */
export async function lade(rel) {
  if (!gibtEs(rel)) falsch(rel + ' fehlt')
  try { return await import(pathToFileURL(join(ordner, rel)).href) } catch (e) { return falsch(rel + ' lässt sich nicht laden: ' + String(e.message).split('\n')[0]) }
}

/** TypeScript-Datei aus der Kopie: Typen prüfen, übersetzen, laden. Das Paket „typescript“ kommt aus dem Forge-Ordner (vorab da). */
export async function ladeTs(rel) {
  if (!gibtEs(rel)) falsch(rel + ' fehlt')
  const ts = createRequire(import.meta.url)('typescript')
  const datei = join(ordner, rel)
  const prog = ts.createProgram([datei], { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, skipLibCheck: true })
  const fehler = ts.getPreEmitDiagnostics(prog)
  if (fehler.length) falsch('Typfehler in ' + rel + ': ' + ts.flattenDiagnosticMessageText(fehler[0].messageText, ' '))
  const js = ts.transpileModule(readFileSync(datei, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  const aus = join(mkdtempSync(join(tmpdir(), 'forge-pruefer-')), 'modul.mjs')
  writeFileSync(aus, js)
  try { return await import(pathToFileURL(aus).href) } catch (e) { return falsch(rel + ' lässt sich nicht laden: ' + String(e.message).split('\n')[0]) }
}
