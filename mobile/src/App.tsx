import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { startActivityReports } from '../../src/core/user-activity'
import { App as NativeApp } from '@capacitor/app'
import { appHinten, appVorn, attachClient, getClient, getState, go, initUpdates, mockUpdateState, openSession, reportActivity, resyncOnResume, toggleArchive, togglePin, updatesResume, useStore, verbindungStarten } from './state/store'
import { mockVerbindung } from './state/verbindung'
import { stromVerbinden } from './state/laufend'
import type { Screen } from './state/reducer'
import { initNative, isNative } from './lib/native'
import { zurueckGesteAn } from './lib/geste'
import { neuigkeitenVonSelbst } from './blatt/Update'
import { initNews, NEWS_SEEN_KEY, type KeyValue } from './lib/news-store'
import { tastaturAn } from './lib/tastatur'
import { melde } from './state/ui'
import { app, chatHinein, hoch, TABS, wischenAn, type Tab } from './ui/ebenen'
import { oeffneChat, tabVon, zurueck } from './ui/gehen'
import { Fenster } from './ui/Fenster'
import { Leiste } from './ui/Leiste'
import { Gross, Meldung, Menue } from './ui/Schwebend'
import { Start } from './screens/Start'
import { Chat } from './screens/Chat'
import { Hintergrund } from './screens/Hintergrund'
import { Gedaechtnis } from './screens/Gedaechtnis'
import { Einstellungen } from './screens/Einstellungen'

const SEITEN: Record<Tab, React.ComponentType<{ aktiv: boolean }>> = { sessions: Start, bg: Hintergrund, mem: Gedaechtnis, set: Einstellungen }

export function App(): React.JSX.Element {
  const screen = useStore((s) => s.screen)
  const tab = tabVon(screen)
  const chat = screen === 'chat'
  const [nachbar, setNachbar] = useState<Tab | null>(null)
  const [besucht, setBesucht] = useState<Set<Tab>>(() => new Set(['sessions']))
  const ph = useRef<HTMLDivElement>(null)

  // Seiten bleiben eingehaengt, sobald man sie einmal gesehen hat (Rollstand, kein Neuaufbau beim Wischen), sind aber unsichtbar
  useEffect(() => { for (const t of [tab, nachbar]) if (t && !besucht.has(t)) setBesucht((b) => new Set([...b, t])) }, [tab, nachbar, besucht])

  useLayoutEffect(() => {
    app.tab = () => tabVon(getState().screen)
    app.chatOffen = () => getState().screen === 'chat'
    app.nachbar = (t) => flushSync(() => setNachbar(t))
    app.zuTab = (t) => go(t)
    app.chatZu = () => go('sessions')
    app.anheften = (id) => { const s = getState().sessions.find((x) => x.id === id); if (s) { void togglePin(s); melde(s.pinned ? 'Gelöst' : 'Angeheftet') } }
    app.archivieren = (id) => { const s = getState().sessions.find((x) => x.id === id); if (s) void toggleArchive(s) }
    const el = ph.current!
    const ab = [wischenAn(el), tastaturAn(el, hoch)]
    return () => ab.forEach((f) => f())
  }, [])

  const warChat = useRef(false)
  useLayoutEffect(() => {
    if (chat && !warChat.current) { setNachbar(tab); chatHinein() }
    warChat.current = chat
  }, [chat, tab])

  // Welle 72: Tippen und Scrollen am Handy zaehlt am PC als "Benutzer ist da" (der automatische Pruefer wartet dann)
  useEffect(() => startActivityReports(window, reportActivity), [])
  useEffect(() => stromVerbinden(), [])
  useEffect(() => {
    const f = (e: KeyboardEvent): void => { if (e.key === 'Escape') zurueck() }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])

  const starten = useCallback(() => {
    const neuigkeiten = (kv?: KeyValue): void => { void initNews(kv).then((auf) => { if (auf) neuigkeitenVonSelbst() }) }
    const q = new URLSearchParams(location.search)
    if (q.get('mock') === '1') {
      // Erfundene Daten fuer Browser und Bilder. screen=pair: kein PC (funde=1, code=1: erfundene PCs im Heimnetz)
      if (q.get('update') === '1') mockUpdateState(q.get('updphase') ?? 'idle')
      // neuigkeiten=w75: zuletzt gelesen war Welle 75, das Fenster geht wie nach einem Update auf
      const gelesen = q.get('neuigkeiten')
      if (gelesen) neuigkeiten({ get: async (k) => (k === NEWS_SEEN_KEY ? gelesen : null), set: async () => undefined })
      if (q.get('screen') === 'pair') { mockVerbindung(q); return }
      void import('./lib/mock').then(({ MockClient }) => { // eigenes Stueck: wer die App normal startet, laedt die erfundenen Daten nie
        attachClient(new MockClient(), { mock: true, pcName: 'BEISPIEL-PC' })
        const start = q.get('screen') as Screen | null
        getClient()?.onReady(() => setTimeout(() => { if (start === 'chat') { go('chat'); void openSession(q.get('chat') ?? 's1') } else if (start) go(start) }, 50))
      })
      return
    }
    // Gekoppelt: gleich zur Chat-Liste (letzter Stand) und den PC suchen; sonst PCs im Heimnetz suchen
    void verbindungStarten()
    // Updates gehen immer, auch ohne PC und ohne Kopplung (Schalter aus: von selbst keine Anfrage)
    void initUpdates().catch(() => undefined)
    neuigkeiten()
  }, [])
  useEffect(() => {
    starten()
    void initNative(() => { appVorn(); void resyncOnResume(); updatesResume() }, zurueck, (sid) => oeffneChat(sid), appHinten)
    return zurueckGesteAn(() => { if (!zurueck() && isNative()) void NativeApp.minimizeApp() })
  }, [starten])

  return (
    <div className="ph" ref={ph}>
      {TABS.map((t) => {
        const S = SEITEN[t]
        const da = t === tab && (!chat || nachbar === t)
        return (da || t === nachbar || besucht.has(t)) && <div key={t} data-ebene={t} className={`pg${da || t === nachbar ? '' : ' weg'}`} aria-hidden={!da || chat}><S aktiv={t === tab && !chat} /></div>
      })}
      {chat && <div data-ebene="chat" className="pg chat"><Chat /></div>}
      <Leiste />
      <Fenster />
      <Menue />
      <Gross />
      <Meldung />
    </div>
  )
}
