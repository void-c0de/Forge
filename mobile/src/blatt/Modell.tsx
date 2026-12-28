// Fenster Modell → Aufwand → Weitere Modelle, Prüfen und Berechtigung. Gilt fuer den offenen Chat ab dem naechsten Auftrag.
import { MODES } from '../../../src/renderer/src/lib/modus'
import { chatTune, EFFORT_REREAD, profileOptions, PROFILE_HELP, PROFILE_LABEL, type ProfileChoice } from '../lib/tune'
import type { EffortChoice, Mode } from '../lib/types'
import { getState, modelleNachfragen, refreshModels, set, setChatEffort, setChatProfile, setMode, useStore } from '../state/store'
import { einstellen } from '../state/taten'
import { eineZurueck, fenster, fensterZu, melde, uiStand, weiter, type Seite } from '../state/ui'
import { Gruppe, Knopf, Wahl, Zeig } from '../ui/Teile'

const auf = (s: Seite): void => { if (uiStand().seiten.length) weiter(s); else fenster(s) }
/** So nennt der Modell-Server das Modell, sonst seine ID. Nichts gekuerzt oder umgeschrieben (Welle 81). */
export const modellName = (id: string, info = getState().modelsInfo): string => info?.models.find((m) => m.id === id)?.name || id || 'Modell'
export const modusName = (m: Mode): string => MODES.find((x) => x.value === m)?.label ?? 'Auto'

export function useTune(): ReturnType<typeof chatTune> { return chatTune(useStore((s) => s.session), useStore((s) => s.tuneDefaults), useStore((s) => s.modelsInfo), useStore((s) => s.model)) }
export const aufwandName = (t: ReturnType<typeof chatTune>): string => t.effortLabel || 'Automatisch'
const setzeModell = (id: string): void => { set({ model: id, ...(getState().session ? { session: { ...getState().session!, model: id } } : {}) }) }
/** „/modell name“: das erste, das so heisst oder den Namen enthaelt; false = keins. */
export function waehleModell(name: string): boolean {
  const l = getState().modelsInfo?.models ?? [], n = name.toLowerCase()
  const passt = (f: (s: string) => boolean): (typeof l)[number] | undefined => l.find((m) => f(m.id.toLowerCase()) || f(modellName(m.id).toLowerCase()))
  const x = passt((s) => s === n) ?? passt((s) => s.includes(n))
  if (x) { setzeModell(x.id); melde(`Modell: ${modellName(x.id)}`) }
  return !!x
}
/** Woran erkennt man ein Modell? Name und Groesse, mehr weiss der Server nicht sicher. */
function Modelle({ alle }: { alle?: boolean }): React.JSX.Element {
  const m = useStore((s) => s.modelsInfo)
  const cur = useStore((s) => s.model || s.modelsInfo?.current || '')
  const t = useTune()
  const imChat = useStore((s) => !!s.session)
  const liste = m?.models ?? []
  const gezeigt = alle ? liste : [...liste].sort((a, b) => Number(b.id === cur) - Number(a.id === cur)).slice(0, 3).sort((a, b) => liste.indexOf(a) - liste.indexOf(b))
  return (
    <>
      {gezeigt.length > 0 ? <Wahl name="Modell" wert={cur} onWahl={(id) => { setzeModell(id); fensterZu() }} punkte={gezeigt.map((x) => ({ wert: x.id, text: modellName(x.id), klein: x.id === m?.current ? 'Am PC eingestellt' : 'Wird beim nächsten Auftrag geladen' }))} />
        : <p className="leer">Der Modell-Server am PC antwortet gerade nicht.</p>}
      {m?.fallback && m.fallback.wanted === cur && <p className="note">„{modellName(m.fallback.wanted)}“ gibt es am PC nicht mehr. Forge nimmt „{modellName(m.fallback.used)}“.</p>}
      {!alle && <Gruppe><Zeig text="Aufwand" wert={aufwandName(t)} onClick={() => weiter({ name: 'Aufwand', inhalt: <Aufwand /> })} />{imChat && <Zeig text="Prüfen" wert={PROFILE_LABEL[t.profile]} onClick={() => weiter({ name: 'Prüfen', inhalt: <Profil /> })} />}</Gruppe>}
      {!alle && liste.length > 3 && <Gruppe><Zeig text="Weitere Modelle" wert={String(liste.length)} onClick={() => weiter({ name: 'Alle Modelle', inhalt: <Modelle alle /> })} /></Gruppe>}
      {alle && <div className="acts"><Knopf text="Liste neu holen" onClick={() => void refreshModels()} /></div>}
    </>
  )
}
function Aufwand(): React.JSX.Element {
  const t = useTune()
  const chat = useStore((s) => !!s.session)
  // Ohne offenen Chat ist es die Vorgabe des PCs fuer neue Chats
  const waehle = (w: EffortChoice): void => {
    fensterZu()
    if (chat) void setChatEffort(w)
    else if (w === 'off') void einstellen('model.thinking', 'off')
    else void (getState().tuneDefaults?.thinking === 'off' ? einstellen('model.thinking', 'adaptive') : Promise.resolve()).then(() => einstellen('model.reasoningEffort', w))
  }
  return (
    <>
      {t.options.length > 0 && <Wahl name="Aufwand" wert={t.effort} onWahl={waehle} punkte={t.options.map((o) => ({ wert: o.value, text: o.label, klein: o.note }))} />}
      <p className="note">{t.effortText || 'Mehr Aufwand heißt gründlicher, aber auch länger.'}{t.options.length > 0 && ` ${t.reread ? EFFORT_REREAD : 'Der Chat wird dabei nicht neu eingelesen.'}`}</p>
    </>
  )
}
function Profil(): React.JSX.Element {
  const t = useTune()
  const d = useStore((s) => s.tuneDefaults)
  return <><Wahl<ProfileChoice> name="Prüfen" wert={t.profile} onWahl={(w) => { eineZurueck(); void setChatProfile(w) }} punkte={profileOptions(d).map((p) => ({ wert: p, text: PROFILE_LABEL[p], klein: PROFILE_HELP[p] }))} /><p className="note">Gilt für diesen Chat ab dem nächsten Auftrag.</p></>
}
function Berechtigung(): React.JSX.Element {
  const mode = useStore((s) => s.mode)
  return <Wahl<Mode> name="Berechtigung" wert={mode} onWahl={(w) => { setMode(w); fensterZu() }} punkte={MODES.map((m) => ({ wert: m.value, text: m.label, klein: m.desc }))} />
}
export const modellFenster = (): void => { void modelleNachfragen(); auf({ name: 'Modell', inhalt: <Modelle /> }) }
export const aufwandFenster = (): void => { void modelleNachfragen(); auf({ name: 'Aufwand', inhalt: <Aufwand /> }) }
export const berechtigungFenster = (): void => auf({ name: 'Berechtigung', inhalt: <Berechtigung /> })
