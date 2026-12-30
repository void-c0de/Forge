import React, { useEffect, useLayoutEffect, useState } from 'react'
import TitleBar, { Fensterknoepfe } from './components/TitleBar'
import Sidebar from './components/Sidebar'
import ChatView from './components/ChatView'
import Composer from './components/Composer'
import ChatSuche from './components/eingabe/ChatSuche'
import TextmenueHost from './components/eingabe/Textmenue'
import ZitierenHost from './components/zitat/Zitieren'
import Seitenfenster from './components/panel/Seitenfenster'
import Einstellungen from './components/einstellungen/Einstellungen'
import Gedaechtnis from './components/gedaechtnis/Gedaechtnis'
import FrageHost from './components/ui/Frage'
import KeywordHelp from './components/KeywordHelp'
import InitDialog from './components/InitDialog'
import { NewsHost } from './components/NewsButton'
import { ContextDialog } from './components/ContextMeter'
import { WinDataOffer } from './components/WinDataPanel'
import CommandPalette from './components/CommandPalette'
import ShortcutsHelp from './components/ShortcutsHelp'
import FeaturesDialog from './components/FeaturesDialog'
import FileContextMenuHost from './components/FileContextMenu'
import { brauchtPuls, pulsAn, strichRuhe } from './lib/ruhe'
import ProjektDialogHost from './components/ordner/ProjektDialog'
import { useOrdnerStart } from './state/ordner'
import { useVorschauStart } from './state/vorschau'
import { useStore, getState, bootstrap, leaveViews, openDrawer, closePanel, isOverlay } from './state/store'
import { runShortcut } from './state/actions'
import { bindingsOf, comboFromEvent, matchShortcut } from './lib/shortcuts'
import DoctorDialog from './components/DoctorDialog'
import GeloeschteChats from './components/GeloeschteChats'
import KopplungFrage from './components/KopplungFrage'
import { useAnimEnabled } from './lib/anim'
import { useSchreibmarke } from './lib/fokus'
import { startAutoscroll } from './lib/autoscroll'
import { startActivityReports } from '../../core/user-activity'
import { getApi } from './state/api'
import { startBackground } from './lib/background'
import { applySavedLayoutSizes } from './lib/resize'
import TooltipHost from './components/ui/Tooltip'
import { SeitenHinweis } from './components/ui/Toast'
import './styles/index.css'

/** Welle 74: Lebenszeichen (Punkt, Laderad) nur, solange etwas laeuft - sonst zeichnet das Fenster nichts (lib/ruhe.ts).
 *  Eigenes Bauteil ohne Ausgabe: sonst wuerde bei jedem Modellaufruf die ganze Oberflaeche neu gerendert. */
function Lebenszeichen(): null {
  const bewegt = useAnimEnabled()
  const an = useStore((s) => brauchtPuls(s)) && bewegt
  useEffect(() => strichRuhe(document.documentElement), [])
  useEffect(() => (an ? pulsAn(document.documentElement) : undefined), [an])
  return null
}

/** Projekte und Ordner laden und aktuell halten (eigenes Bauteil: sonst rechnete die ganze Oberflaeche mit). */
function OrdnerStart(): null { useOrdnerStart(); return null }
/** Vorschau: Seite, Zeitleiste und Notizen des offenen Chats, von selbst oeffnen. */
function VorschauStart(): null { useVorschauStart(); return null }

export default function App(): React.JSX.Element {
  const [ready, setReady] = useState(false)
  const [bootError, setBootError] = useState<string | null>(null)
  const seite = useStore((s) => (s.settingsOpen ? 'einstellungen' : s.memoryOpen ? 'gedaechtnis' : null))
  const collapsed = useStore((s) => s.sidebarCollapsed)
  const panelSizes = useStore((s) => s.settings.ui.panelSizes)
  const sessionId = useStore((s) => s.session?.id ?? 'neu')
  const animEnabled = useAnimEnabled()

  // Welle 18: Mittelklick-Schnellscrollen - Ersatz, falls Chromiums eigenes Verfahren nicht greift (Einstellung wirkt sofort)
  // Welle 72: Tippen, Maus und Mausrad gedrosselt melden - der automatische Pruefer startet nur, wenn du wirklich weg bist
  useEffect(() => startActivityReports(window, (typing) => { void getApi().runs.activity?.({ typing })?.catch(() => undefined) }), [])
  useEffect(() => startAutoscroll(() => getState().settings.ui?.middleClickScroll !== false), [])

  useEffect(() => {
    // Welle 18 (Paket D): danach "Mit Forge öffnen" (Ordner vom Start abholen), Infobereich-Befehle, Ton beim Fertigwerden
    bootstrap().then(() => { setReady(true); void startBackground() }).catch((e: Error) => { setBootError(e.message); setReady(true) })
  }, [])

  // Gespeicherte Panel-Breiten/-Hoehen aus settings.json/localStorage anwenden (ueberlebt Updates)
  useLayoutEffect(() => {
    applySavedLayoutSizes(panelSizes)
  }, [panelSizes])

  // Animationen zentral abschaltbar (Einstellungen / prefers-reduced-motion) - CSS-Übergänge lesen das Attribut.
  useEffect(() => {
    document.documentElement.dataset.anim = animEnabled ? 'on' : 'off'
  }, [animEnabled])

  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        const s = getState()
        // Menues und Dialoge schliessen sich selbst (lib/layers.ts) und haben Vorrang. Danach nur noch, was ueber dem Chat liegt -
        // ein Seitenfenster daneben, Text und laufende Auftraege bleiben unberuehrt.
        if (e.defaultPrevented) return
        if (s.drawerOpen) openDrawer(false)
        else if (s.panel && isOverlay()) closePanel()
        else if (s.memoryOpen || s.settingsOpen) leaveViews()
        return
      }
      // Welle 18: Tastenkuerzel aus EINER Liste (lib/shortcuts.ts), eigene Belegung aus den Einstellungen. Was ein Eingabefeld
      // schon selbst behandelt hat (z. B. Alt+Enter = einreihen), bleibt dort.
      if (e.defaultPrevented || (e.repeat && !/^(Arrow|Page)/.test(e.key))) return // gedrueckt halten nur beim Blaettern
      const combo = comboFromEvent({ key: e.key, code: e.code, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey, altGraph: e.getModifierState?.('AltGraph') })
      const id = matchShortcut(combo, bindingsOf(getState().settings.ui.shortcuts))
      if (!id) return
      e.preventDefault()
      runShortcut(id)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  useSchreibmarke()

  if (!ready) return <div className="boot muted">Lädt …</div>

  return (
    <div className={`app${collapsed ? ' slim' : ''}`}>
      <Lebenszeichen />
      <OrdnerStart />
      <VorschauStart />
      <Sidebar />
      <main className="main">
        <TitleBar />
        {bootError && <div className="err banner">Start-Fehler: {bootError}</div>}
        {seite && <SeitenHinweis />}
        {seite ? (
          <div key={seite} className="view-anim">{seite === 'einstellungen' ? <Einstellungen /> : <Gedaechtnis />}</div>
        ) : (
          <div key={sessionId} className="main-chat view-anim">
            <ChatView />
            <ChatSuche />
            <Composer />
          </div>
        )}
      </main>
      <Seitenfenster />
      <Fensterknoepfe />
      <KeywordHelp />
      <InitDialog />
      <ContextDialog />
      <WinDataOffer />
      <CommandPalette />
      <FileContextMenuHost />
      <TextmenueHost />
      <ZitierenHost />
      <ProjektDialogHost />
      <ShortcutsHelp />
      <FeaturesDialog />
      <NewsHost />
      <DoctorDialog />
      <GeloeschteChats />
      <FrageHost />
      <KopplungFrage />
      <TooltipHost />
    </div>
  )
}
