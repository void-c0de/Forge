// Handy, Welle 79: Ob Android Mitteilungen von Forge zulaesst, sagt Android selbst (die Antwort auf die erste Frage wurde verworfen). Kein
// geprueftes Recht oder ein aelteres Geraet: dann steht auch kein Hinweis da.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
const h = vi.hoisted(() => ({ nativ: true, antwort: (): unknown => ({ display: 'granted' }) }))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => h.nativ }, registerPlugin: () => ({}) }))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: { checkPermissions: async () => h.antwort() } }))
vi.mock('@capacitor-mlkit/barcode-scanning', () => ({ BarcodeFormat: {}, BarcodeScanner: { isSupported: async () => ({ supported: true }), requestPermissions: async () => ({ camera: 'denied' }) } }))
import { mitteilungenErlaubt } from '../src/lib/native'
import { scanQr } from '../src/lib/scan'

afterEach(() => { h.nativ = true })
describe('mitteilungenErlaubt', () => {
  it('nur „granted“ heißt ja; ohne Auskunft und im Browser kein falscher Hinweis', async () => {
    expect(await mitteilungenErlaubt()).toBe(true)
    for (const display of ['denied', 'prompt', 'prompt-with-rationale']) { h.antwort = () => ({ display }); expect(await mitteilungenErlaubt(), display).toBe(false) }
    h.nativ = false
    expect(await mitteilungenErlaubt()).toBe(true)
    h.nativ = true
    h.antwort = () => { throw new Error('gibt es hier nicht') }
    expect(await mitteilungenErlaubt()).toBe(true)
  })
})
describe('Kamera verboten', () => {
  it('nennt beide Auswege, mit den Namen, die in der App stehen', async () => {
    await expect(scanQr()).rejects.toThrow(/Android-Einstellungen bei Forge, oder nimm auf der Seite „Verbinden“ den Punkt „Link einfügen“/)
    const start = readFileSync(join(import.meta.dirname, '../src/screens/Start.tsx'), 'utf8')
    for (const name of ["'Verbinden'", 'text="Link einfügen"']) expect(start).toContain(name)
  })
})
