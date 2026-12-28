// Welle 78: Grundlage fuer das Fenster „Forge ist aktualisiert“ (src/core/neuigkeiten.ts, ohne Oberflaeche): Build-Nummern, Stichpunkte
// zerlegen, Datum und Zeile, Monate, Suche, „seit dem letzten Mal“ und die Entscheidung beim Start. Erfundene Testdaten; aus der
// echten NEUIGKEITEN.json werden nur Nummern und Zerlegung geprueft.
import { describe, it, expect } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as pc from '../src/core/neuigkeiten'
import * as handy from '../mobile/src/lib/neuigkeiten'
import { DEFAULT_SETTINGS, SettingsSchema, UpdateManifestSchema } from '../src/core/types'
import { offerNews } from '../src/main/updater'

const { NEWS, newsAufteilen, newsGelesen, newsKopf, newsMonate, newsPunkt, newsSeit, newsStart, newsSuche, newsTag, newsZeichen, newsZeile, parseNewsEntry, parseNewsList } = pc
type NewsEntry = pc.NewsEntry

const root = resolve(import.meta.dirname, '..')
const e = (id: string, datum = '2026-03-03', mehr: Partial<NewsEntry> = {}): NewsEntry => ({ id, datum, titel: `Erfunden ${id}`, punkte: [`Punkt von ${id}`], ...mehr })
/** w20 (neueste) bis w11 */
const LISTE = Array.from({ length: 10 }, (_, i) => e(`w${20 - i}`))

describe('Build-Nummern', () => {
  it('alle außer dem neuesten Eintrag haben eine Nummer für PC und Handy', () => {
    const ohne = NEWS.slice(1).filter((x) => !(x.build ?? x.bisBuild) || !(x.app ?? x.bisApp)).map((x) => x.id)
    expect(ohne, 'In NEUIGKEITEN.json fehlen Nummern: build und hotfix = „windows“, app und appHotfix = „app“ aus build/ausgabe.json').toEqual([])
    expect(NEWS.filter((x) => (x.build && x.bisBuild) || (x.app && x.bisApp)).map((x) => x.id)).toEqual([])
    // neueste zuerst: Die Nummern steigen nach unten nie
    for (const k of ['pc', 'handy'] as const) {
      const n = NEWS.map((x) => (k === 'pc' ? x.build ?? x.bisBuild : x.app ?? x.bisApp)).filter((x) => x !== undefined)
      expect(n, k).toEqual([...n].sort((a, b) => b - a))
    }
  })
  it('bis Welle 29 ist nur der späteste Build bekannt', () => {
    const alt = NEWS.filter((x) => Number(/\d+/.exec(x.id)![0]) < 30)
    expect(alt).toHaveLength(17)
    for (const x of alt) expect([x.id, x.build, x.app, x.bisBuild, x.bisApp]).toEqual([x.id, undefined, undefined, 55, 40])
    expect(NEWS.find((x) => x.id === 'w77')).toMatchObject({ build: 113, app: 75 })
    expect(NEWS.find((x) => x.id === 'w30')).toMatchObject({ build: 56, app: 41 })
  })
  it('tolerant gelesen: ohne Nummern gültig, Unsinn fällt weg', () => {
    expect(parseNewsEntry(e('w1'))).toEqual(e('w1'))
    expect(parseNewsEntry({ ...e('w1'), build: 7, app: '8', bisBuild: -1, bisApp: 2.5 })).toEqual(e('w1', undefined, { build: 7 }))
    expect(parseNewsList([{ ...e('w2'), build: Number.NaN }, e('w1', undefined, { bisBuild: 5, bisApp: 4 })])).toEqual([e('w2'), e('w1', undefined, { bisBuild: 5, bisApp: 4 })])
  })
  it('gehen über das Manifest bis zur Update-Karte; ein altes Manifest bleibt gültig', async () => {
    const mod = await import(pathToFileURL(join(root, 'scripts/release-manifest.mjs')).href) as { readNews(p: string): { eintraege: NewsEntry[] } }
    const dir = mkdtempSync(join(tmpdir(), 'forge-w78-'))
    try {
      const p = join(dir, 'neu.json')
      writeFileSync(p, JSON.stringify({ eintraege: [e('w3'), { ...e('w2'), build: 9, app: 5, bisBuild: 'x' }, e('w1', undefined, { bisBuild: 8, bisApp: 4 })] }))
      const neuigkeiten = mod.readNews(p)
      expect(neuigkeiten.eintraege).toEqual([e('w3'), e('w2', undefined, { build: 9, app: 5 }), e('w1', undefined, { bisBuild: 8, bisApp: 4 })])
      const m = UpdateManifestSchema.parse({ schemaVersion: 1, platform: 'linux', build: 5, sha: 'b'.repeat(40), date: '', file: 'Forge.AppImage', size: 10, sha256: 'c'.repeat(64), changes: [], history: [], neuigkeiten })
      expect(offerNews(m, { id: 'w1', datum: '' }).news).toEqual([e('w3'), e('w2', undefined, { build: 9, app: 5 })])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('Handy', () => {
  it('nutzt genau dieselben Funktionen und Daten wie der PC', () => {
    expect({ ...handy }).toEqual({ ...pc })
    expect(handy.newsStart).toBe(pc.newsStart)
    expect(handy.NEWS).toBe(pc.NEWS)
  })
})

describe('Stichpunkt zerlegen', () => {
  const text = (s: pc.NewsStueck[]): string => s.map((x) => x.text).join('')
  it('Schild am Anfang, erster Satz, Rest', () => {
    expect(newsPunkt('Handy: Der Chat läuft wieder mit. Fragen sind sichtbar. Und mehr.')).toEqual({ schild: 'Handy', satz: [{ text: 'Der Chat läuft wieder mit.' }], rest: [{ text: 'Fragen sind sichtbar. Und mehr.' }] })
    expect(newsPunkt('Windows: Nur ein Satz.')).toEqual({ schild: 'Windows', satz: [{ text: 'Nur ein Satz.' }], rest: [] })
    expect(newsPunkt('Webseiten-Vorschau: Geht. „Neu laden“ auch.')).toEqual({ schild: 'Vorschau', satz: [{ text: 'Geht.' }], rest: [{ text: '„Neu laden“ auch.' }] })
    expect(newsPunkt('Außerdem: Kein Schild.').schild).toBeUndefined()
    expect(newsPunkt('Auch am Handy: Kein Schild.').schild).toBeUndefined()
  })
  it('kleine Listen: alles in einem Stück', () => {
    expect(newsPunkt('Handy: Eins. Zwei.', false)).toEqual({ schild: 'Handy', satz: [{ text: 'Eins. Zwei.' }], rest: [] })
  })
  it('Abkürzungen und Daten beenden keinen Satz', () => {
    for (const s of ['Hybrid-Modelle (z. B. Beispiel) laufen.', 'Bei „Hallo“ o. Ä. kommt ein Titel.', 'Ein Klick bzw. Antippen zeigt alles.', 'Läuft seit dem 27. Dezember stabil.', 'Siehe Nr. A und ca. Mitte.']) {
      expect(newsPunkt(`${s} Danach mehr.`), s).toEqual({ satz: [{ text: s }], rest: [{ text: 'Danach mehr.' }] })
    }
    expect(text(newsPunkt('Geht ab Windows 11. Vorher nicht.').satz)).toBe('Geht ab Windows 11.')
    expect(text(newsPunkt('Was tun? Klicken!').satz)).toBe('Was tun?')
  })
  it('„Einstellungen unter System“ führt dorthin, mit „Jetzt suchen“ zur Suche nach Updates', () => {
    expect(newsPunkt('Neu ist das Fenster. Du findest es in den Einstellungen unter System.')).toEqual({
      satz: [{ text: 'Neu ist das Fenster.' }],
      rest: [{ text: 'Du findest es in den ' }, { text: 'Einstellungen unter System', ziel: 'neuigkeiten' }, { text: '.' }]
    })
    expect(newsPunkt('„Jetzt suchen“ steht in den Einstellungen unter System, bei „Updates“.', false).satz[1]).toEqual({ text: 'Einstellungen unter System', ziel: 'updateSuche' })
    expect(newsPunkt('Einstellungen unter System').satz).toEqual([{ text: 'Einstellungen unter System', ziel: 'neuigkeiten' }])
  })
  it('in den echten Texten geht nichts verloren und kein Satz endet an einer Abkürzung', () => {
    for (const p of NEWS.flatMap((x) => x.punkte)) {
      const z = newsPunkt(p)
      const schild = z.schild === 'Vorschau' ? 'Webseiten-Vorschau: ' : z.schild ? `${z.schild}: ` : ''
      expect(schild + [text(z.satz), text(z.rest)].filter(Boolean).join(' ')).toBe(p)
      if (z.rest.length) expect(text(z.satz), p).not.toMatch(/(?:\s|\()\p{L}\.$|bzw\.$/u)
    }
  })
})

describe('Datum und Zeile', () => {
  it('„27. Dezember“ ohne Zeitzonenfehler', () => {
    const tz = process.env.TZ
    try {
      for (const z of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/Berlin']) { process.env.TZ = z; expect(newsTag('2026-12-27'), z).toBe('27. Dezember') }
    } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz }
    expect(newsTag('2026-03-01')).toBe('1. März')
    expect(newsTag('2026-13-01')).toBe('2026-13-01')
    expect(newsTag('')).toBe('')
  })
  it('Nummer für PC und Handy; der eigene Build springt nur ohne Nummer ein', () => {
    const x = e('w9', '2026-12-27', { build: 113, app: 75 })
    expect(newsZeile(x, 'pc')).toBe('Build 113, 27. Dezember')
    expect(newsZeile(x, 'handy', 99)).toBe('Build 75, 27. Dezember')
    const alt = e('w8', '2026-10-18', { bisBuild: 55, bisApp: 40 })
    expect(newsZeile(alt, 'pc', 99)).toBe('bis Build 55, 18. Oktober')
    expect(newsZeile(alt, 'handy')).toBe('bis Build 40, 18. Oktober')
    const neu = e('w10', '2026-12-28')
    expect(newsZeile(neu, 'pc', 114)).toBe('Build 114, 28. Dezember')
    expect(newsZeile(neu, 'pc', 0)).toBe('28. Dezember') // selbst gebaut
    expect(newsZeile({ ...neu, datum: '' }, 'pc', 114)).toBe('Build 114')
  })
  it('Kopf: Zusatz erst ab zwei neuen Updates und nie beim Nachlesen', () => {
    const l = [e('w10', '2026-12-28'), ...LISTE]
    expect(newsKopf({ seite: 'pc', eigenerBuild: 114, anzahl: 3 }, l)).toEqual({ titel: 'Forge ist aktualisiert', zeile: 'Build 114, 28. Dezember. 3 Updates seit dem letzten Mal' })
    expect(newsKopf({ seite: 'pc', eigenerBuild: 114, anzahl: 1 }, l).zeile).toBe('Build 114, 28. Dezember')
    expect(newsKopf({ seite: 'pc', eigenerBuild: 114, anzahl: 3, erneut: true }, l)).toEqual({ titel: 'Neuigkeiten', zeile: 'Build 114, 28. Dezember' })
    expect(newsKopf({ seite: 'pc' }, [])).toEqual({ titel: 'Forge ist aktualisiert', zeile: '' })
  })
})

describe('Ältere Updates', () => {
  it('Aufteilung: eins groß, drei davor, der Rest eingeklappt', () => {
    const a = newsAufteilen(LISTE)
    expect([a.neu?.id, a.davor.map((x) => x.id), a.aeltere[0]?.id, a.aeltere.length]).toEqual(['w20', ['w19', 'w18', 'w17'], 'w16', 6])
    expect(newsAufteilen([])).toEqual({ neu: undefined, davor: [], aeltere: [] })
  })
  it('Monatsgruppen in der Reihenfolge der Liste, Jahre getrennt', () => {
    const l = [e('w5', '2027-01-02'), e('w4', '2026-12-31'), e('w3', '2026-12-01'), e('w2', '2026-01-09'), e('w1', '')]
    expect(newsMonate(l).map((g) => [g.monat, g.eintraege.map((x) => x.id)])).toEqual([['Januar 2027', ['w5']], ['Dezember 2026', ['w4', 'w3']], ['Januar 2026', ['w2']], ['Ohne Datum', ['w1']]])
  })
  it('Suche: alle Wörter, Groß/Klein egal, Umlaute tolerant', () => {
    const l = [e('w3', undefined, { titel: 'Größere Schrift', punkte: ['Die Übersicht ist ruhiger.'] }), e('w2', undefined, { titel: 'Suche', punkte: ['Findet Straßen.', 'Auch die Schrift.'] }), e('w1')]
    const ids = (q: string): string[] => newsSuche(l, q).map((x) => x.id)
    expect(ids('')).toEqual(['w3', 'w2', 'w1'])
    expect(ids('  ')).toEqual(['w3', 'w2', 'w1'])
    expect(ids('SCHRIFT')).toEqual(['w3', 'w2'])
    expect(ids('schrift übersicht')).toEqual(['w3']) // Titel und Punkt
    expect(ids('schrift strassen')).toEqual(['w2'])
    for (const q of ['größere', 'groessere', 'grossere', 'GRÖSSERE', 'gro\u0308ßere', 'uebersicht', 'ubersicht']) expect(ids(q), q).toEqual(['w3'])
    expect(ids('schrift gibtesnicht')).toEqual([])
  })
})

describe('Seit dem letzten Mal', () => {
  it('zählt ab dem gelesenen Stand; die Linie steht vor dem ersten bekannten Update', () => {
    expect(newsSeit({ newsSeenId: 'w19', newsToastId: 'w19' }, LISTE)).toEqual({ anzahl: 1, grenze: 1 })
    expect(newsSeit({ newsSeenId: 'w17', newsToastId: 'w19' }, LISTE)).toEqual({ anzahl: 3, grenze: 3 })
    expect(LISTE[newsSeit({ newsSeenId: 'w17' }, LISTE).grenze!]?.id).toBe('w17')
  })
  it('nie geöffnet: der zuletzt gestartete Stand zählt', () => {
    expect(newsSeit({ newsSeenId: '', newsToastId: 'w18' }, LISTE)).toEqual({ anzahl: 2, grenze: 2 })
  })
  it('mehr als sichtbar: Zahl ja, Linie nein', () => {
    expect(newsSeit({ newsSeenId: 'w16' }, LISTE)).toEqual({ anzahl: 4, grenze: null })
  })
  it('nichts Neues, unbekannter oder leerer Stand: weder Zahl noch Linie', () => {
    for (const s of [{ newsSeenId: 'w20' }, { newsSeenId: 'w3', newsToastId: 'w19' }, { newsSeenId: 'fremd' }, { newsSeenId: 'w21' }, {}]) expect(newsSeit(s, LISTE), JSON.stringify(s)).toEqual({ anzahl: 0, grenze: null })
  })
})

describe('Entscheidung beim Start', () => {
  const start = (s: pc.NewsStand, l = LISTE): ReturnType<typeof newsStart> => newsStart(s, l)
  it('allererster Start: kein Fenster, kein Zeichen, still gemerkt; das nächste Update zeigt sich', () => {
    const a = start({ newsSeenId: '', newsToastId: '' }, LISTE.slice(1))
    expect(a).toEqual({ fensterAuf: false, zeichen: false, merken: { newsSeenId: 'w19', newsToastId: 'w19' } })
    expect(newsZeichen({}, LISTE)).toBe(false)
    expect(start(a.merken!)).toEqual({ fensterAuf: true, zeichen: false, merken: { newsToastId: 'w20' } })
  })
  it('nach einem Update genau einmal von selbst; weggeklickt bleibt nur das Zeichen, bis es gelesen ist', () => {
    let s: pc.NewsStand = { newsSeenId: 'w18', newsToastId: 'w19', newsAuto: true }
    const a = start(s)
    expect(a).toEqual({ fensterAuf: true, zeichen: false, merken: { newsToastId: 'w20' } })
    s = { ...s, ...a.merken } // sofort gemerkt, dann X, Escape oder Klick daneben
    expect(newsZeichen(s, LISTE)).toBe(true)
    expect(newsSeit(s, LISTE)).toEqual({ anzahl: 2, grenze: 2 })
    expect(start(s)).toEqual({ fensterAuf: false, zeichen: true, merken: null })
    s = { ...s, ...newsGelesen(s, LISTE) }
    expect(newsZeichen(s, LISTE)).toBe(false)
    expect(start(s)).toEqual({ fensterAuf: false, zeichen: false, merken: null })
    expect(newsGelesen(s, LISTE)).toBeNull()
  })
  it('„automatisch zeigen“ aus: nur das Zeichen; späteres Einschalten holt das Fenster nicht nach', () => {
    const s: pc.NewsStand = { newsSeenId: 'w19', newsToastId: 'w19', newsAuto: false }
    const a = start(s)
    expect(a).toEqual({ fensterAuf: false, zeichen: true, merken: { newsToastId: 'w20' } })
    expect(start({ ...s, ...a.merken, newsAuto: true })).toEqual({ fensterAuf: false, zeichen: true, merken: null })
  })
  it('Neuigkeiten nie geöffnet: Fenster kommt, der letzte gestartete Stand geht beim Merken nicht verloren', () => {
    const s: pc.NewsStand = { newsSeenId: '', newsToastId: 'w17' }
    const a = start(s)
    expect(a).toEqual({ fensterAuf: true, zeichen: false, merken: { newsSeenId: 'w17', newsToastId: 'w20' } })
    // weggeklickt, neu gestartet, Zeichen angeklickt: Zahl und Linie stimmen immer noch
    expect(newsSeit({ ...s, ...a.merken }, LISTE)).toEqual({ anzahl: 3, grenze: 3 })
    expect(newsZeichen({ ...s, ...a.merken }, LISTE)).toBe(true)
  })
  it('Stand aus der Liste gefallen: Fenster ja, aber ohne Zahl', () => {
    const s = { newsSeenId: 'w2', newsToastId: 'w2' }
    expect(start(s).fensterAuf).toBe(true)
    expect(newsSeit(s, LISTE)).toEqual({ anzahl: 0, grenze: null })
  })
  it('zurück auf einem alten Build: kein Fenster, kein Zeichen, nichts wird zurückgedreht; danach geht es normal weiter', () => {
    for (const s of [{ newsSeenId: 'w22', newsToastId: 'w22' }, { newsSeenId: 'w18', newsToastId: 'w22' }, { newsSeenId: 'w22', newsToastId: 'w18' }, { newsSeenId: 'w20b', newsToastId: 'w20b' }]) {
      expect(start(s), JSON.stringify(s)).toEqual({ fensterAuf: false, zeichen: false, merken: null })
      expect(newsGelesen(s, LISTE)).toBeNull()
    }
    const s = { newsSeenId: 'w22', newsToastId: 'w22' }
    const spaeter = [e('w23'), e('w22'), e('w21'), ...LISTE]
    expect(start(s, spaeter.slice(1))).toEqual({ fensterAuf: false, zeichen: false, merken: null })
    expect(start(s, spaeter).fensterAuf).toBe(true)
    expect(newsSeit(s, spaeter)).toEqual({ anzahl: 1, grenze: 1 })
  })
  it('keine Neuigkeiten eingebaut: nichts passiert', () => {
    expect(start({}, [])).toEqual({ fensterAuf: false, zeichen: false, merken: null })
    expect(start({ newsSeenId: 'w1' }, [])).toEqual({ fensterAuf: false, zeichen: false, merken: null })
  })
})

describe('Einstellung „Nach Updates automatisch zeigen“', () => {
  it('Standard an, auch für Einstellungen von früher; Aus bleibt aus', () => {
    expect(DEFAULT_SETTINGS.ui.newsAuto).toBe(true)
    expect(SettingsSchema.parse({ ui: { newsSeenId: 'w1' } }).ui.newsAuto).toBe(true)
    expect(SettingsSchema.parse({ ui: { newsAuto: false } }).ui.newsAuto).toBe(false)
  })
})
