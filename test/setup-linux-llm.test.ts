// scripts/setup-linux-llm.sh: die Wahl der Grafikkarte mit erfundenen Listen - die eigenstaendige Karte gewinnt auch dann, wenn die
// Prozessor-Grafik mehr (geteilten) Speicher meldet. Dazu die Suche nach der Chat-Vorlage.
import { afterAll, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const skript = readFileSync(join(__dirname, '..', 'scripts', 'setup-linux-llm.sh'), 'utf8')
const holeFn = (name: string): string => new RegExp(`^${name}\\(\\) \\{[\\s\\S]*?^\\}`, 'm').exec(skript)![0]
const fn = holeFn('waehle_karte')
const waehle = (liste: string, karten: string): string => execFileSync('bash', ['-c', `${fn}\nwaehle_karte "$1" "$2"`, 'x', liste, karten], { encoding: 'utf8' }).trim()

describe.runIf(process.platform === 'linux')('Grafikkarte waehlen', () => {
  const liste = 'Available devices:\n  Vulkan0: Beispiel Prozessor-Grafik (RADV A) (31000 MiB, 30000 MiB free)\n  Vulkan1: Beispiel Karte klein (8192 MiB, 8000 MiB free)\n  Vulkan2: Beispiel Karte gross (24576 MiB, 24000 MiB free)'
  it('eigenstaendig vor Prozessor-Grafik, dann nach Speicher', () => {
    expect(waehle(liste, 'Beispiel Karte klein\nBeispiel Karte gross')).toBe('Vulkan2')
    expect(waehle(liste, 'Beispiel Karte klein')).toBe('Vulkan1')
  })
  it('Art unbekannt: die mit dem meisten Speicher; nur Software oder nichts: leer', () => {
    expect(waehle(liste, '')).toBe('Vulkan0')
    expect(waehle('  Vulkan0: llvmpipe (LLVM 19) (64000 MiB, 64000 MiB free)', '')).toBe('')
    expect(waehle('Available devices:', '')).toBe('')
  })
})

describe.runIf(process.platform === 'linux')('Chat-Vorlage finden', () => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-vorlage-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const datei = (p: string, t = 'x'): string => { const z = join(dir, p); mkdirSync(dirname(z), { recursive: true }); writeFileSync(z, t); return z }
  const finde = (config: string, modell: string): { gut: string; hinweis: string } => {
    const r = spawnSync('bash', ['-c', `set -euo pipefail\n${holeFn('finde_vorlage')}\nT="$(finde_vorlage "$1" "$2")"\necho "$T"`, 'x', config, modell], { encoding: 'utf8' })
    expect(r.status).toBe(0)
    return { gut: r.stdout.trim(), hinweis: r.stderr }
  }
  it('nichts da: leer; eine in der Naehe: diese; mehrere: die fuer Agenten, sonst keine mit Hinweis', () => {
    const modell = datei('mein ordner/modelle/m/modell.gguf'), ohne = join(dir, 'config.yaml')
    expect(finde(ohne, modell)).toEqual({ gut: '', hinweis: '' })
    const eine = datei('mein ordner/modelle/vorlagen/chat_template_a.jinja')
    expect(finde(ohne, modell).gut).toBe(eine)
    datei('mein ordner/modelle/vorlagen/chat_template_b.jinja')
    expect(finde(ohne, modell)).toEqual({ gut: '', hinweis: expect.stringContaining('chat_template_b.jinja') })
    const agent = datei('mein ordner/modelle/vorlagen/chat_template_c_agentic.jinja')
    expect(finde(ohne, modell).gut).toBe(agent)
    // die aus der bisherigen Einrichtung geht vor, solange es sie gibt
    const alt = datei('alt/eigene vorlage.jinja')
    expect(finde(datei('config.yaml', `cmd: |\n  -m "x" --jinja --chat-template-file "${alt}"\n  -c 1`), modell).gut).toBe(alt)
    expect(finde(datei('config.yaml', 'cmd: --chat-template-file /gibt/es/nicht.jinja -c 1'), modell).gut).toBe(agent)
  })
})
