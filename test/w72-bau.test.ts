// Welle 72 (Paket A): Bau und Gewicht. Waechter gegen stille Rueckschritte: grosse 3D-Bibliotheken wieder in der Startdatei,
// ungenutzte Pakete in der fertigen App, Farbsprung beim Start, Release-Workflows mit falschem Pfadfilter.
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const read = (f: string): string => readFileSync(join(root, f), 'utf8')

/** Pakete, die ab `entry` erreichbar sind. dynamic = auch import('…') mitgehen. Reine Typ-Importe zaehlen nicht. */
function packagesFrom(entry: string, dynamic: boolean): Set<string> {
  const pkgs = new Set<string>()
  const seen = new Set<string>()
  const open = [join(root, entry)]
  const alias = (s: string): string => s.replace(/^@core/, join(root, 'src/core')).replace(/^@renderer/, join(root, 'src/renderer/src'))
  while (open.length) {
    const file = open.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const src = readFileSync(file, 'utf8')
    const specs = [...src.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?'([^']+)'/gm)].map((m) => m[1])
    if (dynamic) specs.push(...[...src.matchAll(/(?<!: |typeof |as )\bimport\('([^']+)'\)(?!\.[A-Z])/g)].map((m) => m[1]))
    for (const spec of specs) {
      const p = alias(spec)
      const fest = /\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(spec) // Datei eines Pakets direkt (Welle 78: Vorlagen-Rechner als Text)
      if (fest) { pkgs.add(fest[1]!); continue }
      if (!/^[./]|^[A-Z]:/i.test(p) || (p === spec && !spec.startsWith('.'))) {
        if (!spec.startsWith('node:')) pkgs.add(spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'))
        continue
      }
      const base = resolve(dirname(file), p)
      const hit = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((f) => existsSync(f) && statSync(f).isFile())
      if (hit && /\.tsx?$/.test(hit)) open.push(hit)
    }
  }
  return pkgs
}

describe('Gewicht der App', () => {
  it('kein 3D-Paket mehr in der Oberflaeche und in package.json (der 3D-Graph ist weg)', () => {
    const schwer = (n: string): boolean => /^(three|postprocessing|@react-three\/.*|@types\/three)$/.test(n)
    const alle = packagesFrom('src/renderer/src/main.tsx', true)
    expect([...alle]).toEqual(expect.arrayContaining(['react', 'react-dom', 'marked'])) // der Sucher findet wirklich etwas
    expect([...alle].filter(schwer)).toEqual([])
    const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string>; devDependencies: Record<string, string> }
    expect([...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)].filter(schwer)).toEqual([])
  })

  it('dependencies enthaelt nur, was der Main-Prozess zur Laufzeit laedt (alles andere buendelt vite -> devDependencies)', () => {
    const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string> }
    const main = packagesFrom('src/main/index.ts', true)
    expect(Object.keys(pkg.dependencies).filter((d) => !main.has(d))).toEqual([])
    // package-lock.json passt dazu (npm ci bricht sonst ab)
    const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, { dependencies?: Record<string, string> }> }
    expect(lock.packages[''].dependencies).toEqual(pkg.dependencies)
  })
})

describe('Start ohne Farbsprung', () => {
  it('Fenster und index.html starten in der aktuellen Hintergrundfarbe --bg', () => {
    const [, hell, dunkel] = /--bg:\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)/i.exec(read('src/renderer/src/styles/tokens.css'))!
    expect(read('src/main/look.ts')).toContain(`{ dark: '${dunkel}', light: '${hell}' }`)
    expect(read('src/main/index.ts')).toContain('backgroundColor: applyWindowLook()')
    const html = read('src/renderer/index.html')
    expect(html).toContain(`background: ${dunkel}`)
    expect(html).toContain(`background: ${hell}`)
  })
})

describe('Workflows', () => {
  it('android.yml: kein Artefakt-Upload vor dem Release, NEUIGKEITEN.json baut die App neu', () => {
    const y = read('.github/workflows/android.yml')
    expect(y).not.toMatch(/uses: actions\/upload-artifact/)
    expect(/paths: \[(.*)\]/.exec(y)?.[1]).toContain("'NEUIGKEITEN.json'")
  })

  it('linux.yml/windows.yml ueberspringen reine Doku, aber nichts, was in Forge eingebaut ist', () => {
    for (const f of ['linux.yml', 'windows.yml']) {
      const ignore = /paths-ignore: \[(.*)\]/.exec(read(`.github/workflows/${f}`))![1]
      expect(ignore, f).toContain("'docs/harness/**'")
      expect(ignore, f).not.toMatch(/'docs\/\*\*'|docs\/llm|NEUIGKEITEN/) // docs/llm = eingebautes Handbuch (handbook.ts)
    }
  })
})
