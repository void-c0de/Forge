// Welle 91: Mitteilungen am PC - Text-Aufbereitung und Takt als reine Funktionen (core/mitteilung.ts), dazu Schalter und Windows-Kennung.
// Nur erfundene Texte.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ersterSatz, fertigMeldung, istZwischenstand, kuerzen, MITTEILUNG_MAX, WIN_APP_ID, ZWISCHEN_ABSTAND_MS, zwischenKennung, zwischenTakt, zwischenText } from '../src/core/mitteilung'
import { DEFAULT_SETTINGS, HARNESS_VERIFY_ID, SettingsSchema } from '../src/core/types'
import { SEITEN } from '../src/renderer/src/components/einstellungen/felder'

const lies = (p: string): string => readFileSync(join(__dirname, '..', p), 'utf8')

describe('Text eines Zwischenstands', () => {
  it('der Satz des Modells bleibt wörtlich, nur Markdown-Zeichen fallen weg', () => {
    expect(zwischenText('Ich lege **Backend** und die `statischen` Dateien an.')).toBe('Ich lege Backend und die statischen Dateien an.')
    expect(zwischenText('## Nächster Schritt\n\n- Ich prüfe die _Anmeldung_\n- danach die [Startseite](http://127.0.0.1:3000/)')).toBe('Nächster Schritt Ich prüfe die Anmeldung danach die Startseite')
    expect(zwischenText('> Jetzt kommt die Datei mein_modul.py dran.')).toBe('Jetzt kommt die Datei mein_modul.py dran.')
  })
  it('Titel-Marke, Denktext und Vermerk des Harness stehen nicht in der Mitteilung', () => {
    expect(zwischenText('<titel>Wetter-App</titel>Ich baue zuerst die Übersicht.')).toBe('Ich baue zuerst die Übersicht.')
    expect(zwischenText('<think>Soll ich erst lesen? Ja.</think>\nIch lese zuerst die Einstellungen.')).toBe('Ich lese zuerst die Einstellungen.')
    expect(zwischenText('<think>nie geschlossen')).toBe('')
    expect(zwischenText('[Harness] Bitte zuerst lesen und dann ändern.')).toBe('')
  })
  it('Gegenprobe: nur das Ende des Denktexts (Server ohne Denk-Kanal) - was davor steht, war Nachdenken', () => {
    expect(zwischenText('Soll ich erst lesen? Lieber ja.</think>Ich lese zuerst die Einstellungen.')).toBe('Ich lese zuerst die Einstellungen.')
    expect(zwischenText('Nur gedacht und nichts gesagt.</think>')).toBe('')
    expect(ersterSatz('Das war knapp gedacht.</think>\nDie Seite läuft jetzt. Mehr unten.')).toBe('Die Seite läuft jetzt.')
  })
  it('Gegenprobe: `Code` in der Zeile bleibt wörtlich, Tabellenzeilen sind kein Satz, kein halbes Emoji am Schnitt', () => {
    expect(zwischenText('Ich prüfe `src/*.ts` und `__init__.py` und danach **alles** andere.')).toBe('Ich prüfe src/*.ts und __init__.py und danach alles andere.')
    expect(zwischenText('| Datei | Zweck |\n|---|---|\n| a.ts | Der Kern |')).toBe('')
    expect(zwischenText('Ich lege die Tabelle an.\n| Datei | Zweck |\n|---|---|')).toBe('Ich lege die Tabelle an.')
    const k = kuerzen('😀'.repeat(150), 20)
    expect(k.endsWith('…')).toBe(true)
    expect(/[\uD800-\uDBFF]…$/.test(k)).toBe(false)
  })
  it('Gegenprobe: ein entgleister Text hält Forge nicht auf (vorher über 20 Sekunden für 200 000 Klammern)', () => {
    const start = Date.now()
    for (const boese of ['['.repeat(200_000), '[a]('.repeat(60_000), '!['.repeat(100_000), '```\n'.repeat(50_000), '<think>'.repeat(40_000), '*_'.repeat(100_000), '> '.repeat(100_000)]) {
      zwischenText(boese); ersterSatz(boese)
    }
    expect(Date.now() - start).toBeLessThan(3_000)
    expect(zwischenText('Ich räume jetzt auf. ' + '['.repeat(200_000))).toMatch(/^Ich räume jetzt auf\./)
  })
  it('reiner Code ohne Satz ergibt keine Mitteilung; Code neben einem Satz fällt weg', () => {
    expect(zwischenText('```ts\nexport const eine = 1\nexport const zwei = 2\n```')).toBe('')
    expect(zwischenText('```\nnpm run build und noch mehr')).toBe('') // nicht geschlossen
    expect(zwischenText('`src/a.ts`')).toBe('')
    expect(zwischenText('   ')).toBe('')
    expect(zwischenText('| a | b |\n|---|---|')).toBe('')
    expect(zwischenText('Ich ergänze die Prüfung:\n```ts\nif (!x) return\n```\nDanach der Test.')).toBe('Ich ergänze die Prüfung: Danach der Test.')
  })
  it('kürzt an einer Wortgrenze auf rund 200 Zeichen', () => {
    const lang = Array.from({ length: 60 }, (_, i) => 'wort'.repeat(1 + (i % 3))).join(' ')
    const t = zwischenText(`Ich ${lang}`)
    expect(t.length).toBeLessThanOrEqual(MITTEILUNG_MAX)
    expect(t.length).toBeGreaterThan(MITTEILUNG_MAX * 0.6)
    expect(t.endsWith('…')).toBe(true)
    expect(`Ich ${lang}`.startsWith(t.slice(0, -1) + ' ')).toBe(true) // endet auf einem ganzen Wort
    expect(kuerzen('kurz', 10)).toBe('kurz')
    expect(kuerzen('eins, zwei drei', 11)).toBe('eins, zwei…')
    expect(kuerzen('x'.repeat(50), 20)).toBe('x'.repeat(19) + '…') // ein einziges langes Wort
  })
  it('wirft nie, auch nicht bei Unsinn', () => {
    expect(zwischenText(undefined as unknown as string)).toBe('')
    expect(ersterSatz(null as unknown as string)).toBe('')
  })
})

describe('was als Zwischenstand zählt', () => {
  const m = (content: string, ids: string[], mehr: object = {}): Parameters<typeof istZwischenstand>[0] => ({ role: 'assistant', content, toolCalls: ids.map((id) => ({ id })), ...mehr })
  it('nur eine Antwort mit Text UND Werkzeug-Aufrufen', () => {
    expect(istZwischenstand(m('Ich lese die Datei.', ['call_1']), HARNESS_VERIFY_ID)).toBe(true)
    expect(istZwischenstand(m('Alles erledigt.', []), HARNESS_VERIFY_ID)).toBe(false) // der Schlusstext
    expect(istZwischenstand(m('  ', ['call_1']), HARNESS_VERIFY_ID)).toBe(false)
    expect(istZwischenstand({ role: 'tool', content: 'Ausgabe eines Befehls', toolCalls: [{ id: 'x' }] }, HARNESS_VERIFY_ID)).toBe(false)
    expect(istZwischenstand(m('versteckt', ['call_1'], { hidden: 'wieder' }), HARNESS_VERIFY_ID)).toBe(false)
  })
  it('der Prüfbefehl, den Forge selbst an die Schlussantwort hängt, macht daraus keinen Zwischenstand', () => {
    expect(istZwischenstand(m('Fertig, die Seite steht.', [`${HARNESS_VERIFY_ID}_1`]), HARNESS_VERIFY_ID)).toBe(false)
  })
})

describe('Meldung „fertig“', () => {
  it('erster Satz der Schlussantwort unter „Fertig: <Chat>“', () => {
    expect(fertigMeldung('success', 'Wetter-App', '## Fertig\n\nDie Übersicht zeigt jetzt z. B. die Woche. Der Test ist grün.')).toEqual({ title: 'Fertig: Wetter-App', body: 'Die Übersicht zeigt jetzt z. B. die Woche.' })
    expect(fertigMeldung('success', 'Wetter-App', 'Die Datei index.html ist angelegt! Mehr war nicht zu tun.')).toEqual({ title: 'Fertig: Wetter-App', body: 'Die Datei index.html ist angelegt!' })
  })
  it('ohne brauchbaren Satz oder ohne Erfolg bleibt es wie bisher', () => {
    expect(fertigMeldung('success', 'Wetter-App', '')).toEqual({ title: 'Forge: Auftrag fertig', body: 'Wetter-App' })
    expect(fertigMeldung('success', 'Wetter-App', '```\nnur code hier drin\n```')).toEqual({ title: 'Forge: Auftrag fertig', body: 'Wetter-App' })
    expect(fertigMeldung('incomplete', 'Wetter-App', 'Ich bin nicht fertig geworden.')).toEqual({ title: 'Forge: Auftrag beendet', body: 'Wetter-App' })
    expect(fertigMeldung('aborted', 'Wetter-App', undefined)).toEqual({ title: 'Forge: Auftrag beendet', body: 'Wetter-App' })
  })
})

describe('Takt', () => {
  it('die erste Mitteilung kommt sofort, die nächste frühestens nach dem Abstand', () => {
    expect(zwischenTakt(0, 5_000)).toEqual({ jetzt: true })
    expect(zwischenTakt(100_000, 100_000 + 4_000)).toEqual({ jetzt: false, warteMs: ZWISCHEN_ABSTAND_MS - 4_000 })
    expect(zwischenTakt(100_000, 100_000 + ZWISCHEN_ABSTAND_MS)).toEqual({ jetzt: true })
    expect(zwischenTakt(100_000, 90_000)).toEqual({ jetzt: true }) // Uhr zurückgestellt: nicht ewig warten
  })
  it('Kennung je Chat: fest, kurz genug für Windows, verschieden je Chat', () => {
    const a = zwischenKennung('sitzung-eins'), b = zwischenKennung('sitzung-zwei')
    expect(a).toBe(zwischenKennung('sitzung-eins'))
    expect(a).not.toBe(b)
    expect(a).toMatch(/^zw[0-9a-f]{14}$/)
  })
})

describe('Schalter und Windows-Kennung', () => {
  it('„Zwischenstände melden“ steht direkt unter „Benachrichtigungen“, ist an und hat einen Hilfetext', () => {
    const felder = SEITEN.find((s) => s.id === 'allgemein')!.oben!.find((g) => g.id === 'melden')!.felder
    const i = felder.findIndex((f) => f.art === 'schalter' && f.key === 'ui.notifications')
    const f = felder[i + 1]!
    expect(f).toMatchObject({ art: 'schalter', key: 'ui.notifyProgress', name: 'Zwischenstände melden' })
    expect(f.hilfe.length).toBeGreaterThan(20)
    expect(f.mehr).toContain('Benachrichtigungen')
    expect(DEFAULT_SETTINGS.ui.notifyProgress).toBe(true)
    expect(SettingsSchema.parse({ ui: { notifyProgress: false } }).ui.notifyProgress).toBe(false)
    expect(SettingsSchema.parse({ ui: {} }).ui.notifyProgress).toBe(true) // alte settings.json
  })
  it('Forge trägt unter Windows dieselbe Kennung wie die Verknüpfung des Installers', () => {
    expect(lies('electron-builder.yml')).toMatch(new RegExp(`^appId: ${WIN_APP_ID.replace(/\./g, '\\.')}\\s*$`, 'm'))
    expect(lies('src/main/index.ts')).toMatch(/process\.platform === 'win32'[^\n]*app\.setAppUserModelId\(WIN_APP_ID\)/)
  })
})
