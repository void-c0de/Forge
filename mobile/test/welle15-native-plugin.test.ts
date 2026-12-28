// Welle 15 (Pruefung): startet den JVM-Test des nativen Update-Plugins (test-native/run.sh: ForgeUpdatePlugin.java mit Attrappen
// der Android-/Capacitor-Klassen, HTTPS-Testserver auf 127.0.0.1). Ohne JDK (javac/keytool) oder unter Windows uebersprungen -
// in der Action Android-APK laeuft er immer. Kein Internet, kein echter Token, nur erfundene Daten.
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const has = (cmd: string): boolean => process.platform !== 'win32' && spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0
const jdk = has('javac') && has('java') && has('keytool')

describe('natives Update-Plugin (JVM)', () => {
  it.skipIf(!jdk)('Token nur an api.github.com, .part + Umbenennen, sha256, cleanup mit Symlink-Cache, Pfade nur im Update-Ordner', () => {
    const r = spawnSync('bash', [fileURLToPath(new URL('../test-native/run.sh', import.meta.url))], { encoding: 'utf8', timeout: 170_000 })
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    expect(out, out).toContain('ZITAT OK') // Welle 74: „Zitieren“ in der Auswahl-Leiste (ForgeZitatTest.java)
    expect(out, out).toContain('ALLE OK')
    expect(r.status, out).toBe(0)
  }, 180_000)
})
