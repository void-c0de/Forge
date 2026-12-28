// Welle 54: Bilder direkt aus der Android-App hochladen (ausschliesslich erfundene Testdaten)
import { describe, it, expect } from 'vitest'
import { CH } from '../src/lib/types'
import { stripDataUrlPrefix, MAX_MOBILE_IMAGES } from '../src/lib/image-upload'
import { ALLOWED_CALLS, checkRemoteBild } from '../../src/main/remote'
import { IPC } from '../../src/core/ipc-channels'

describe('Welle 54 – Bilder vom Handy', () => {
  it('Fernzugriff gibt attach:vision und attach:saveImage frei, aber keine Host-Dateidialoge', () => {
    expect(CH.ATTACH_VISION).toBe(IPC.ATTACH_VISION)
    expect(CH.ATTACH_SAVE_IMAGE).toBe(IPC.ATTACH_SAVE_IMAGE)
    expect(ALLOWED_CALLS.has(IPC.ATTACH_VISION)).toBe(true)
    expect(ALLOWED_CALLS.has(IPC.ATTACH_SAVE_IMAGE)).toBe(true)
    expect(ALLOWED_CALLS.has(IPC.FILES_PICK)).toBe(false)
    // Welle 74: Bilder der Schritte ansehen - nur per Dateiname aus <Daten>/attachments, nie ein freier Pfad
    expect(checkRemoteBild({ file: 'a.png', path: 'C:\\geheim.png' })).toEqual({ file: 'a.png' })
    for (const file of ['..\\x.png', '../x.png', 'C:\\x.png', '/etc/x', '']) expect(() => checkRemoteBild({ file })).toThrow()
    expect(() => checkRemoteBild({ path: 'C:\\x.png' })).toThrow()
  })

  it('stripDataUrlPrefix entfernt data-URL-Kopf sauber und Limit ist 8', () => {
    expect(stripDataUrlPrefix('data:image/png;base64,AAAA1234')).toBe('AAAA1234')
    expect(stripDataUrlPrefix('BBBB5678')).toBe('BBBB5678')
    expect(MAX_MOBILE_IMAGES).toBe(8)
  })
})
