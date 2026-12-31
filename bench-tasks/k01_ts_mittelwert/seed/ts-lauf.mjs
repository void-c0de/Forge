// Lädt eine TypeScript-Datei zum Testen: prüft die Typen und übersetzt sie in ein Modul. Braucht nur das Paket „typescript“ (liegt bereit).
import ts from 'typescript'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function lade(pfad) {
  const datei = resolve(pfad)
  const prog = ts.createProgram([datei], { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, skipLibCheck: true })
  const fehler = ts.getPreEmitDiagnostics(prog)
  if (fehler.length) throw new Error('Typfehler in ' + pfad + ': ' + fehler.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join(' | '))
  const js = ts.transpileModule(readFileSync(datei, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  const aus = join(mkdtempSync(join(tmpdir(), 'ts-lauf-')), 'modul.mjs')
  writeFileSync(aus, js)
  return import(pathToFileURL(aus).href)
}
