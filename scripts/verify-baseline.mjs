// Prueft die Testsuite gegen eine Liste bekannt roter Tests (Ausgangsstand je Plattform).
// Rot nur, wenn ein Test fehlschlaegt, der NICHT in der Liste steht. Neu gruene Tests werden gemeldet.
// Ohne E2E-Tests (echte Fenster und Mausklicks, wackelig): die laufen extra mit npm run test:e2e.
//   node scripts/verify-baseline.mjs           -> pruefen
//   node scripts/verify-baseline.mjs --update  -> Liste neu schreiben (nur bewusst, z. B. nach dem Aufraeumen)
// Eintrag der Liste: Name des Tests oder { test, grund } mit einer Begruendung.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const update = process.argv.includes('--update')
const listFile = join('test', `bekannt-rot-${process.platform}.json`)
const out = join('.forge', 'tmp', 'vitest-ergebnis.json')
mkdirSync(join('.forge', 'tmp'), { recursive: true })
rmSync(out, { force: true }) // kein altes Ergebnis, falls vitest abstuerzt

const r = spawnSync('npx', ['vitest', 'run', '--exclude=test/**/*e2e*', '--reporter=dot', '--reporter=json', `--outputFile.json=${out}`], { stdio: ['ignore', 'inherit', 'inherit'], shell: true })
if (!existsSync(out)) { console.error(`verify-baseline: kein Ergebnis (${out}), vitest-Exit ${r.status}`); process.exit(1) }

const res = JSON.parse(readFileSync(out, 'utf8'))
const name = (file, t) => `${file.replace(/\\/g, '/').replace(/^.*?\/test\//, 'test/')} > ${t.fullName ?? t.title}`
const failed = new Set()
const passed = new Set() // uebersprungene (z. B. ohne Bildschirm) zaehlen weder als rot noch als gruen
for (const f of res.testResults ?? []) {
  const bad = (f.assertionResults ?? []).filter((t) => t.status === 'failed')
  for (const t of bad) failed.add(name(f.name, t))
  for (const t of f.assertionResults ?? []) if (t.status === 'passed') passed.add(name(f.name, t))
  if (!bad.length && f.status === 'failed') failed.add(name(f.name, { title: '(Datei laeuft nicht)' }))
}

const known = new Map((existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')) : []).map((e) => (typeof e === 'string' ? [e, ''] : [e.test, e.grund])))

if (update) {
  writeFileSync(listFile, JSON.stringify([...failed].sort().map((t) => (known.get(t) ? { test: t, grund: known.get(t) } : t)), null, 2) + '\n')
  console.log(`verify-baseline: ${failed.size} bekannt rote Tests in ${listFile} geschrieben`)
  process.exit(0)
}

const neu = [...failed].filter((t) => !known.has(t))
const gruen = [...known.keys()].filter((t) => passed.has(t))
if (gruen.length) console.log(`verify-baseline: ${gruen.length} bekannt rote Tests sind jetzt gruen (Liste mit --update kuerzen):\n  ${gruen.join('\n  ')}`)
if (neu.length) {
  console.error(`verify-baseline: ${neu.length} NEUE rote Tests (nicht im Ausgangsstand ${listFile}):\n  ${neu.join('\n  ')}`)
  process.exit(1)
}
console.log(`verify-baseline: gruen (${failed.size} rot, alle bekannt aus ${listFile})`)
