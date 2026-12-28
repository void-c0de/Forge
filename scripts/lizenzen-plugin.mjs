// Welle 74: Vite-Zusatz - legt neben den gebuendelten Code eine LIZENZEN.txt mit den Lizenztexten aller Pakete, die wirklich darin stecken
// (die Pakete selbst werden nicht mehr mit ausgeliefert, ihre Lizenzen verlangen aber den Hinweis). Schriften: Lizenz liegt neben den Dateien.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** Paketordner zu einer Modul-Adresse (auch verschachtelt und mit @bereich/name), sonst null. */
export function paketOrdner(id) {
  const p = String(id).replace(/^\0/, '').replace(/\\/g, '/').split('?')[0]
  const i = p.lastIndexOf('/node_modules/')
  if (i < 0) return null
  const r = p.slice(i + 14).split('/')
  return p.slice(0, i + 14) + (r[0].startsWith('@') ? `${r[0]}/${r[1]}` : r[0])
}

export function lizenzText(ordner) {
  const out = []
  for (const dir of [...new Set(ordner)].sort()) {
    let name = dir.split('/node_modules/').pop(), version = '', license = ''
    try { const j = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); name = j.name ?? name; version = j.version ?? ''; license = typeof j.license === 'string' ? j.license : '' } catch { continue }
    const file = existsSync(dir) ? readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f)) : undefined
    out.push(`${name} ${version}${license ? ` (${license})` : ''}\n\n${file ? readFileSync(join(dir, file), 'utf8').trim() : 'Lizenztext siehe Paketseite.'}`)
  }
  return out.join(`\n\n${'-'.repeat(80)}\n\n`) + '\n'
}

export default function lizenzen() {
  return {
    name: 'forge-lizenzen',
    generateBundle() {
      const dirs = [...this.getModuleIds()].map(paketOrdner).filter(Boolean)
      if (dirs.length) this.emitFile({ type: 'asset', fileName: 'LIZENZEN.txt', source: lizenzText(dirs) })
    }
  }
}
