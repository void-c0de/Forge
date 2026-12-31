// Welle 28 (App): Neuigkeiten-Fenster, Zeichen bis zum Lesen (gemerkt im privaten App-Speicher), Fenster nach einem Update (Welle 78),
// Funktionen-Sheet (gleiche Daten wie am PC, ohne Ausprobieren), Update-Karte mit Neuigkeiten. Speicher = Attrappe, erfundene Daten.
import { describe, it, expect, beforeEach } from 'vitest'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Neuigkeiten, updateSeite } from '../src/blatt/Update'
import { Funktionen } from '../src/screens/Einstellungen'
import { initNews, newsEntschieden, newsLesen, newsNeu, getNewsState, newsHot, resetNewsForTest, NEWS_SEEN_KEY, NEWS_TOAST_KEY, type KeyValue } from '../src/lib/news-store'
import { NEWS, LATEST_NEWS_ID } from '../src/lib/neuigkeiten'
import { FEATURES } from '../../src/renderer/src/lib/features'

function memKv(init: Record<string, string> = {}): KeyValue & { data: Record<string, string> } {
  const data = { ...init }
  return { data, async get(k) { return data[k] ?? null }, async set(k, v) { data[k] = v } }
}

beforeEach(() => resetNewsForTest())

describe('Neuigkeiten', () => {
  it('neueste groß oben, drei davor offen, der Rest eingeklappt mit Anzahl; Build der App und Datum daneben', () => {
    const html = renderToStaticMarkup(createElement(Neuigkeiten, {}))
    expect(html).toContain(`<h2>${NEWS[0]!.titel}</h2>`)
    expect((html.match(/<section class="davor">/g) ?? []).length).toBe(3)
    expect((html.match(/aria-expanded="false"/g) ?? []).length).toBe(1)
    expect(html).toContain(`<span>Ältere Updates</span><span>${NEWS.length - 4}</span>`)
    expect(html).toContain(`<time>Build ${NEWS[1]!.app}${NEWS[1]!.appHotfix ? ` - Hotfix ${NEWS[1]!.appHotfix}` : ''}, `)
    expect(html).not.toContain(NEWS[5]!.titel) // eingeklappt steht nichts unsichtbar da
  })
})

describe('Hervorhebung', () => {
  it('nach einem Update an (Fenster einmal von selbst), nach dem Lesen aus und gemerkt', async () => {
    const kv = memKv({ [NEWS_SEEN_KEY]: 'w1' })
    expect(await initNews(kv)).toBe(true)
    expect(kv.data[NEWS_TOAST_KEY]).toBe(LATEST_NEWS_ID)
    expect(newsHot(getNewsState())).toBe(false) // noch offen, ob das Fenster aufgeht: kein kurzes Aufblinken
    newsEntschieden()
    expect(newsHot(getNewsState())).toBe(true)
    expect(newsNeu().anzahl).toBe(0) // „w1“ kennt die Liste nicht
    newsLesen()
    expect(newsHot(getNewsState())).toBe(false)
    await Promise.resolve(); await Promise.resolve()
    expect(kv.data[NEWS_SEEN_KEY]).toBe(LATEST_NEWS_ID)
    // zweiter Start: kein Fenster, kein Zeichen
    resetNewsForTest()
    expect(await initNews(kv)).toBe(false)
    expect(newsHot(getNewsState())).toBe(false)
  })

  it('vor dem Laden nie hervorgehoben; Speicherfehler = kein Fenster', async () => {
    expect(newsHot(getNewsState())).toBe(false)
    const broken: KeyValue = { get: async () => { throw new Error('kaputt') }, set: async () => undefined }
    expect(await initNews(broken)).toBe(false)
  })
})

describe('Was kann Forge?', () => {
  it('zeigt alle Bereiche und Funktionen, PC-Funktionen mit „nur am PC“', () => {
    const html = renderToStaticMarkup(createElement(Funktionen))
    for (const f of FEATURES) expect(html, f.id).toContain(f.name.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;'))
    expect(html).toContain('(nur am PC)')
    expect(html).toContain('Wischen am Handy')
    expect(html).not.toContain('Holo')
  })
})

describe('Neuigkeiten eines Updates', () => {
  it('gruppiert, neueste oben; ohne Neuigkeiten die Aenderungen', () => {
    const zeig = (a: Parameters<typeof updateSeite>[0]): string => { const s = updateSeite(a); return renderToStaticMarkup(createElement(Fragment, null, s.kopf, s.inhalt, s.fuss)) }
    const html = zeig({ build: 42, frisch: [{ titel: 'Titel Neu', punkte: ['Punkt Neu'] }, { titel: 'Titel Alt', punkte: ['Punkt Alt'] }] })
    expect(html).toContain('Neu in Build 42')
    expect(html.indexOf('Titel Neu')).toBeLessThan(html.indexOf('Titel Alt'))
    expect(html.indexOf('Titel Alt')).toBeLessThan(html.indexOf('Ab hier hast du alles schon'))
    expect(html.indexOf('Ab hier hast du alles schon')).toBeLessThan(html.indexOf(NEWS[0]!.titel))
    expect(zeig({ build: 42, frisch: [{ titel: '', punkte: ['<b>Betreff</b>'] }] })).toContain('&lt;b&gt;Betreff')
  })
})
