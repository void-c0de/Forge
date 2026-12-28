// Welle 15 (Oberflaeche Desktop): Update-Knopf oben rechts (nur mit Update, Glanz pausiert per framegate), Karte "Update Build N"
// mit Aenderungen/Fortschritt/Frage bei laufendem Auftrag, Warnknopf bei abgelehntem Token, Einstellungen → Updates (Token,
// Anleitung, Auto-Pruefung, Jetzt pruefen, Build/Commit). Preload-API = Mock, nur erfundene Testdaten.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import type { UpdateStatus } from '../src/core/types'

const h = vi.hoisted(() => ({ installs: [] as { whenIdle: boolean }[], tokens: [] as string[], checks: 0 }))
vi.mock('../src/renderer/src/state/api', async () => {
  const { createMockApi } = await import('../src/renderer/src/state/mockApi')
  const api = createMockApi()
  const base = await api.updates!.status()
  api.updates = {
    status: async () => base,
    check: async () => { h.checks++; return { ...base, lastResult: 'aktuell', message: 'Forge ist aktuell (Build 40).', lastCheckAt: 1 } },
    install: async (o) => { h.installs.push(o); return { ...base, phase: 'downloading' } },
    cancel: async () => base,
    setToken: async (o) => { h.tokens.push(o.token); return { ...base, token: { set: !!o.token, encrypted: true } } },
    onStatus: () => () => undefined
  }
  return { getApi: () => api, isMock: () => true }
})
import { getState, setStateForTests, applyUpdateStatus, installUpdate, runActive, tokenDaysLeft, setUpdateToken, checkUpdates } from '../src/renderer/src/state/store'
import Sidebar from '../src/renderer/src/components/Sidebar'
import UpdateButton, { UpdateCardBody, updatePill, progressPct, fmtBytes } from '../src/renderer/src/components/UpdateButton'
import { ORTE } from '../src/renderer/src/components/einstellungen/felder'
import UpdateSettings, { UpdateSuche, tokenLine, resultLine, TokenToPhoneView } from '../src/renderer/src/components/UpdateSettings'
import { DEFAULT_SETTINGS } from '../src/preload/api'

const text = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim()
const root = join(import.meta.dirname, '..')

function status(over: Partial<UpdateStatus> = {}): UpdateStatus {
  return {
    current: { version: '0.1.0', build: 40, sha: 'a'.repeat(40), commit: 'aaaaaaa', builtAt: '2026-10-13T10:00:00.000Z' },
    platform: 'linux', dev: false, autoCheck: true, token: { set: true, encrypted: true }, phase: 'idle',
    available: { build: 42, sha: 'b'.repeat(40), date: '2026-10-15T10:00:00.000Z', file: 'Forge.AppImage', size: 3 * 1024 * 1024, changes: ['Erfundene Aenderung C', 'Erfundene Aenderung B'], olderOmitted: false, releaseUrl: 'https://github.com/void-c0de/Forge/releases/tag/forge-linux' },
    lastCheckAt: Date.now(), lastResult: 'neu', message: 'Build 42 ist verfügbar.', canInstall: true, target: '/home/erfunden/Apps/Forge.AppImage',
    ...over
  }
}
const noop = (): void => undefined

beforeEach(() => {
  h.installs.length = 0
  h.tokens.length = 0
  setStateForTests({ settings: DEFAULT_SETTINGS, update: null, updateCardOpen: false, runs: [], activeRunId: null, toasts: [], liveText: false, llmBusy: false })
})

describe('Update-Knopf oben rechts', () => {
  it('nur sichtbar mit Update; Beschriftung folgt dem Zustand; abgelehnter Token = Warnknopf', () => {
    expect(updatePill(null).kind).toBeNull()
    expect(updatePill(status({ available: null })).kind).toBeNull()
    expect(updatePill(status())).toMatchObject({ kind: 'update', label: 'Update' })
    expect(updatePill(status({ phase: 'downloading', progress: { received: 50, total: 200 } })).label).toBe('Lädt 25 %')
    expect(updatePill(status({ phase: 'waiting' })).label).toBe('Nach dem Auftrag')
    expect(updatePill(status({ phase: 'installing' })).label).toBe('Startet neu …')
    expect(updatePill(status({ available: null, token: { set: true, encrypted: true, invalid: true } }))).toMatchObject({ kind: 'token', label: 'Zugang für Updates' })
  })

  it('ruhiger Knopf ohne Glanz und ohne Unicode-Zeichen; ohne Update nichts', () => {
    setStateForTests({ update: status() })
    const html = renderToStaticMarkup(<UpdateButton />)
    expect(html).toContain('class="tb-update"')
    expect(html).not.toContain('shine')
    expect(html).toContain('data-icon=')
    expect(text(html)).toBe('Update')
    setStateForTests({ update: status({ available: null }) })
    expect(renderToStaticMarkup(<UpdateButton />)).toBe('')
    setStateForTests({ update: status({ available: null, token: { set: true, encrypted: true, invalid: true } }) })
    const token = renderToStaticMarkup(<UpdateButton />)
    expect(token).toContain('data-icon="warn"')
    expect(text(token)).toBe('Zugang für Updates')
  })

  it('steht unten in der linken Leiste, nur wenn es ein Update gibt', () => {
    setStateForTests({ update: null, serverStatus: null })
    expect(renderToStaticMarkup(<Sidebar />)).not.toContain('tb-update')
    setStateForTests({ update: status() })
    expect(renderToStaticMarkup(<Sidebar />)).toContain('tb-update')
  })
})

describe('Karte "Update Build N"', () => {
  it('Aenderungen, Groesse, Commit, Knoepfe', () => {
    const html = renderToStaticMarkup(<UpdateCardBody u={status()} ask={false} onInstall={noop} onAfterRun={noop} onAskCancel={noop} onCancel={noop} onClose={noop} />)
    const t = text(html)
    expect(t).toContain('Update Build 42')
    expect(t).toContain('Erfundene Aenderung C')
    expect(t).toContain('Erfundene Aenderung B')
    expect(t).toContain('Jetzt Build 40, Download 3,0 MB')
    expect(html).toContain('title="Installiert aaaaaaa, neu bbbbbbb"')
    expect(html).toContain('3,0\u00a0MB') // nie allein in der naechsten Zeile
    expect(t).toContain('Jetzt aktualisieren')
    expect(t).toContain('Später')
    expect(t).not.toContain('Nach dem Auftrag aktualisieren?')
  })

  it('Frage bei laufendem Auftrag: "Nach dem Auftrag aktualisieren?"', () => {
    const t = text(renderToStaticMarkup(<UpdateCardBody u={status()} ask onInstall={noop} onAfterRun={noop} onAskCancel={noop} onCancel={noop} onClose={noop} />))
    expect(t).toContain('Ein Auftrag läuft gerade. Nach dem Auftrag aktualisieren?')
    expect(t).toContain('Nach dem Auftrag aktualisieren')
    expect(t).toContain('Abbrechen')
    expect(t).not.toContain('Jetzt aktualisieren')
  })

  it('Fortschritt, Pruefen, Warten, Fehler, kein Austausch moeglich', () => {
    let t = text(renderToStaticMarkup(<UpdateCardBody u={status({ phase: 'downloading', progress: { received: 1024 * 1024, total: 3 * 1024 * 1024 } })} ask={false} onInstall={noop} onAfterRun={noop} onAskCancel={noop} onCancel={noop} onClose={noop} />))
    expect(t).toContain('Lädt … 1,0 MB von 3,0 MB (33 %)')
    expect(t).toContain('Abbrechen')
    expect(t).not.toContain('Jetzt aktualisieren')
    t = text(renderToStaticMarkup(<UpdateCardBody u={status({ phase: 'verifying' })} ask={false} onInstall={noop} onAfterRun={noop} onAskCancel={noop} onCancel={noop} onClose={noop} />))
    expect(t).toContain('Prüft, ob der Download vollständig und echt ist')
    t = text(renderToStaticMarkup(<UpdateCardBody u={status({ phase: 'waiting' })} ask={false} onInstall={noop} onAfterRun={noop} onAskCancel={noop} onCancel={noop} onClose={noop} />))
    expect(t).toContain('wird nach dem laufenden Auftrag installiert')
    t = text(renderToStaticMarkup(<UpdateCardBody u={status({ phase: 'error', message: 'Prüfsumme stimmt nicht – Download verworfen, nichts wurde ersetzt.' })} ask={false} onInstall={noop} onAfterRun={noop} onAskCancel={noop} onCancel={noop} onClose={noop} />))
    expect(t).toContain('Prüfsumme stimmt nicht')
    expect(t).toContain('Erneut versuchen')
    const html = renderToStaticMarkup(<UpdateCardBody u={status({ canInstall: false, installHint: 'Nur das AppImage (Release „forge-linux“) kann sich selbst austauschen.' })} ask={false} onInstall={noop} onAfterRun={noop} onAskCancel={noop} onCancel={noop} onClose={noop} />)
    expect(text(html)).toContain('Nur das AppImage')
    expect(html).toContain('href="https://github.com/void-c0de/Forge/releases/tag/forge-linux"')
    expect(text(html)).not.toContain('Jetzt aktualisieren')
  })

  it('Hilfen: Prozent, Groessen', () => {
    expect(progressPct(undefined)).toBe(0)
    expect(progressPct({ received: 3, total: 2 })).toBe(100)
    expect(fmtBytes(512)).toBe('1 KB')
    expect(fmtBytes(140 * 1024 * 1024)).toBe('140,0 MB')
  })
})

describe('Store', () => {
  it('Auftrag laeuft -> "busy" ohne Aufruf; danach mit whenIdle', async () => {
    setStateForTests({ update: status(), runs: [{ runId: 'r1', sessionId: 's', status: 'running', startedAt: 1, title: 'x' } as never] })
    expect(runActive(getState())).toBe(true)
    expect(await installUpdate(false)).toBe('busy')
    expect(h.installs).toEqual([])
    expect(await installUpdate(true)).toBe('ok')
    expect(h.installs).toEqual([{ whenIdle: true }])
    setStateForTests({ runs: [] })
    expect(await installUpdate(false)).toBe('ok')
    expect(h.installs.at(-1)).toEqual({ whenIdle: false })
  })

  it('401 -> einmaliger Fehler-Toast "Token abgelaufen oder ungültig – neuen eintragen"', () => {
    setStateForTests({ update: status({ available: null }) })
    applyUpdateStatus(status({ available: null, token: { set: true, encrypted: true, invalid: true }, message: 'Update-Token abgelaufen oder ungültig – neuen eintragen (Einstellungen → Updates).' }))
    applyUpdateStatus(status({ available: null, token: { set: true, encrypted: true, invalid: true }, message: 'Update-Token abgelaufen oder ungültig – neuen eintragen (Einstellungen → Updates).' }))
    const errs = getState().toasts.filter((t) => t.kind === 'error')
    expect(errs).toHaveLength(1)
    expect(errs[0].text).toMatch(/Token abgelaufen oder ungültig – neuen eintragen/)
  })

  it('Pruefung Welle 15: 401 beim Installieren = ein Toast (nicht doppelt); Release nicht mehr neuer -> Hinweis statt stummem Verschwinden', () => {
    setStateForTests({ update: status({ phase: 'downloading' }) })
    const msg = 'Update-Token abgelaufen oder ungültig – neuen eintragen (Einstellungen → Updates).'
    applyUpdateStatus(status({ phase: 'error', token: { set: true, encrypted: true, invalid: true }, message: msg }))
    expect(getState().toasts.filter((t) => t.kind === 'error').map((t) => t.text)).toEqual([msg])
    setStateForTests({ update: status({ phase: 'downloading' }), toasts: [] })
    applyUpdateStatus(status({ phase: 'idle', available: null, lastResult: 'aktuell', message: 'Forge ist inzwischen aktuell (Build 40 im Release) – kein Update nötig.' }))
    expect(getState().toasts.map((t) => t.text)).toEqual(['Forge ist inzwischen aktuell (Build 40 im Release) – kein Update nötig.'])
  })

  it('Token laeuft bald ab -> Hinweis; neues Update -> Hinweis auf den Knopf', () => {
    setStateForTests({ update: status({ available: null }) })
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString()
    applyUpdateStatus(status({ available: null, token: { set: true, encrypted: true, expiresAt: soon } }))
    expect(getState().toasts.some((t) => /läuft in 3 Tagen ab.*Nur nötig, solange Forge auf GitHub nicht öffentlich ist\./.test(t.text))).toBe(true)
    applyUpdateStatus(status())
    const neu = getState().toasts.find((t) => /Build 42 ist da/.test(t.text))!
    expect(neu.action!.label).toBe('Ansehen')
    neu.action!.run()
    expect(getState().updateCardOpen).toBe(true)
    expect(tokenDaysLeft(undefined)).toBeNull()
  })

  it('ohne Zugang (Projekt privat), Limit und abgelehnter Token bei oeffentlichem Projekt: kein einziger Hinweis springt auf', () => {
    setStateForTests({ update: status({ available: null, lastResult: 'none', message: undefined }), toasts: [] })
    const ab = new Date(Date.now() - 86_400_000).toISOString()
    for (let i = 0; i < 3; i++) {
      applyUpdateStatus(status({ available: null, phase: 'checking', token: { set: true, encrypted: true, expiresAt: ab } }))
      applyUpdateStatus(status({ available: null, lastResult: 'aktuell', ohneZugang: true, token: { set: true, encrypted: true, expiresAt: ab } }))
      applyUpdateStatus(status({ available: null, token: { set: false, encrypted: false }, lastResult: 'ohne-token', message: 'Für Updates braucht Forge gerade noch deinen Zugang zu GitHub.' }))
      applyUpdateStatus(status({ available: null, token: { set: false, encrypted: false }, lastResult: 'warten', message: 'GitHub nimmt gerade keine Anfragen an.' }))
    }
    expect(getState().toasts).toEqual([])
  })

  it('Token speichern und Jetzt pruefen gehen an den Hauptprozess', async () => {
    await setUpdateToken('github_pat_ERFUNDEN_ui')
    expect(h.tokens).toEqual(['github_pat_ERFUNDEN_ui'])
    const before = h.checks
    const s = await checkUpdates()
    expect(h.checks).toBe(before + 1)
    expect(s?.message).toMatch(/aktuell/)
    expect(getState().update?.lastResult).toBe('aktuell')
  })
})

describe('Einstellungen → Updates', () => {
  it('Token-Feld, Anleitung, Auto-Pruefung, Jetzt pruefen, Build/Commit - jedes Feld mit Hilfetext', () => {
    setStateForTests({ update: status() })
    const beides = (): string => renderToStaticMarkup(<><UpdateSuche /><UpdateSettings /></>)
    const html = beides()
    const t = text(html)
    expect(t).toContain('Forge 0.1.0, Build 40')
    expect(html).toContain('type="password"')
    expect(t).toContain('Build 42 ansehen')
    setStateForTests({ update: status({ token: { set: true, encrypted: true, invalid: true } }) })
    expect(text(renderToStaticMarkup(<UpdateSettings />))).toContain('Token abgelaufen oder ungültig – neuen eintragen')
    setStateForTests({ update: status({ available: undefined }) })
    expect(text(beides())).toContain('Jetzt suchen')
    // ohne Zugang: suchen geht immer; erst wenn GitHub Forge ohne ihn nicht zeigt, steht der Weg dorthin daneben - ruhig, nicht rot
    setStateForTests({ update: status({ available: undefined, token: { set: false, encrypted: false }, lastResult: 'aktuell', message: 'Forge ist aktuell (Build 40).', ohneZugang: true }) })
    expect(text(beides())).toContain('Jetzt suchen')
    expect(text(beides())).not.toContain('Zugang eintragen')
    expect(text(beides())).toContain('GitHub für Updates (optional)')
    expect(text(beides())).toContain('Nur nötig, solange Forge auf GitHub nicht öffentlich ist.')
    expect(beides()).not.toContain('disabled=""')
    setStateForTests({ update: status({ available: undefined, token: { set: false, encrypted: false }, lastResult: 'ohne-token', message: 'x' }) })
    expect(text(renderToStaticMarkup(<UpdateSuche />))).toMatch(/Für Updates braucht Forge gerade noch deinen Zugang zu GitHub\..*Zugang eintragen Jetzt suchen/)
    expect(beides()).not.toContain('role="alert"')
    // abgelehnter Token: neuer Zugang oder noch einmal suchen
    setStateForTests({ update: status({ available: undefined, token: { set: true, encrypted: true, invalid: true }, lastResult: 'fehler' }) })
    expect(text(renderToStaticMarkup(<UpdateSuche />))).toMatch(/Zugang eintragen Jetzt suchen/)
    // die Anleitung steht hinter "Mehr" und nennt jeden Schritt
    const src = readFileSync(join(root, 'src/renderer/src/components/UpdateSettings.tsx'), 'utf8')
    for (const x of ['github.com/settings/personal-access-tokens/new', 'Only select repositories', 'Read-only']) expect(src).toContain(x)
    expect((html.match(/aria-expanded="false">Mehr</g) ?? []).length).toBeGreaterThanOrEqual(4)
  })

  it('Token-Zeile: verschluesselt, Ablauf, ungueltig, unlesbar, keiner', () => {
    const now = Date.parse('2026-10-15T00:00:00Z')
    expect(tokenLine(status({ token: { set: false, encrypted: false } }), now).text).toMatch(/Kein Token/)
    expect(tokenLine(status({ token: { set: true, encrypted: true, invalid: true } }), now)).toEqual({ text: 'Token abgelaufen oder ungültig – neuen eintragen.', bad: true })
    expect(tokenLine(status({ token: { set: true, encrypted: false, unreadable: true } }), now).bad).toBe(true)
    // Forge ist oeffentlich: abgelehnt, abgelaufen oder unlesbar ist dann egal
    for (const token of [{ set: true, encrypted: true, expiresAt: '2026-10-01T00:00:00.000Z' }, { set: true, encrypted: false, unreadable: true }]) {
      expect(tokenLine(status({ token, ohneZugang: true }), now)).toEqual({ text: expect.stringMatching(/Updates kommen auch ohne ihn/), bad: false })
    }
    expect(resultLine(status({ lastResult: 'warten', message: 'GitHub nimmt gerade keine Anfragen an' })).bad).toBe(false)
    const ok = tokenLine(status({ token: { set: true, encrypted: true, expiresAt: '2026-11-14T00:00:00.000Z' } }), now)
    expect(ok.text).toMatch(/verschlüsselt/)
    expect(ok.text).toMatch(/in 30 Tagen/)
    expect(tokenLine(status({ token: { set: true, encrypted: false } }), now).text).toMatch(/Dateirechte/)
    expect(resultLine(status({ lastResult: 'fehler', message: 'GitHub ist nicht erreichbar' })).bad).toBe(true)
    expect(resultLine(status({ phase: 'checking' })).text).toBe('Prüfe …')
  })

  it('die automatische Suche ist ein Schalter auf der Seite System, der Rest steht unter Erweitert', () => {
    expect(ORTE.find((o) => o.feld.art === 'schalter' && o.feld.key === 'updates.autoCheck')).toMatchObject({ seite: { id: 'system' }, erweitert: false })
    expect(ORTE.find((o) => o.feld.art === 'block' && o.feld.block === 'updates')).toMatchObject({ seite: { id: 'system' }, erweitert: true })
  })
})

describe('Welle 15 (App): Token an die Handy-App geben', () => {
  const rs = (clients: { id: string; device: string; address: string; connectedAt: number }[], listening = true) => ({ enabled: listening, listening, port: 7420, addresses: ['192.168.178.20'], clients, pairing: '' })
  const render = (tokenSet: boolean, st: ReturnType<typeof rs> | null): string => text(renderToStaticMarkup(<TokenToPhoneView tokenSet={tokenSet} st={st} busy={false} onSend={() => undefined} />))
  it('Zustaende: ohne Token, Fernzugriff aus, kein Handy, verbundenes Handy mit Knopf; Hilfetext nennt Heimnetz/VPN', () => {
    expect(render(false, rs([]))).toContain('Erst einen Zugang speichern.')
    expect(render(true, rs([], false))).toContain('Zugriff vom Handy')
    expect(render(true, rs([]))).toContain('Kein Handy verbunden')
    const t = render(true, rs([{ id: 'c1', device: 'Handy 1', address: '192.168.178.201', connectedAt: 0 }]))
    expect(t).toMatch(/Handy 1\s+192\.168\.178\.201/)
    expect(t).toContain('An Handy senden')
    expect(readFileSync(join(root, 'src/renderer/src/components/UpdateSettings.tsx'), 'utf8')).toContain('Nur über die gekoppelte Verbindung im Heimnetz oder VPN und nur auf deinen Klick')
  })
  it('Einstellungen → Updates zeigt den Abschnitt und sagt nicht mehr "nie an die Handy-App"', () => {
    const src = readFileSync(join(root, 'src/renderer/src/components/UpdateSettings.tsx'), 'utf8')
    expect(src).toContain('<TokenToPhone tokenSet=')
    expect(src).not.toMatch(/nie an die\s+Handy-App/)
  })
})
