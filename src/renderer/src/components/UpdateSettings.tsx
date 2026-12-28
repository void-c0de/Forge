// Welle 15: Einstellungen → Updates. Aktuelle Version mit "Jetzt suchen" (UpdateSuche, steht oben auf der Seite) - geht immer, auch ohne
// Zugang. Zugang (Token: Fine-grained, nur Lesen, verschluesselt gespeichert) nur, solange das Projekt privat ist, mit Anleitung zum Anlegen.
// Jedes Feld mit Hilfetext.
import React, { useEffect, useState } from 'react'
import type { RemoteStatus, UpdateStatus } from '../../../preload/api'
import { useStore, checkUpdates, setUpdateToken, openUpdateCard, tokenDaysLeft, sendUpdateTokenToDevice, loadUpdateVersions, installUpdateVersion, installFest, unpinUpdate, cancelUpdate, openSettings } from '../state/store'
import { UPDATE_VERSIONS_KEEP, type UpdateVersionList } from '../../../core/types'
import { ausgabeText, vergleicheAusgabe, type AusgabeOderBuild } from '../../../core/ausgabe'
import { ZUGANG_NUR_WENN_PRIVAT, ZUGANG_SATZ } from '../../../core/update-pause'
import { getApi } from '../state/api'
import { hotfixNurFest, UpdateFortschritt } from './UpdateButton'
import { Button } from './ui/Button'
import { fragen } from './ui/Frage'
import { Nachfrage, Opt } from './einstellungen/Zeilen'
import { isWindows } from '../../../core/platform'

const WIN = isWindows()

function when(ts: number): string {
  if (!ts) return 'noch nie'
  const d = new Date(ts)
  return new Date().toDateString() === d.toDateString()
    ? `heute ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`
    : d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** Ohne Zugang gibt GitHub gerade nichts her: laden oder andere Versionen zeigen ginge nicht. */
const zugangFehlt = (u: UpdateStatus): boolean => !u.token.set && u.lastResult === 'ohne-token'

/** Zeile zum Token (rein, testbar). */
export function tokenLine(u: UpdateStatus | null, now = Date.now()): { text: string; bad: boolean } {
  if (!u) return { text: 'Lade Status …', bad: false }
  const t = u.token
  if (t.set && u.ohneZugang) return { text: `${t.unreadable ? 'Der gespeicherte Token lässt sich auf diesem System nicht entschlüsseln.' : 'GitHub nimmt den gespeicherten Token nicht mehr an.'} Das macht nichts: Updates kommen auch ohne ihn, du kannst ihn entfernen.`, bad: false }
  if (t.unreadable) return { text: 'Der gespeicherte Token lässt sich auf diesem System nicht entschlüsseln – bitte neu eintragen.', bad: true }
  if (!t.set) return { text: `Kein Token eingetragen. ${ZUGANG_NUR_WENN_PRIVAT}`, bad: false }
  if (t.invalid) return { text: 'Token abgelaufen oder ungültig – neuen eintragen.', bad: true }
  const where = t.encrypted ? (WIN ? 'verschlüsselt mit deiner Windows-Anmeldung' : 'verschlüsselt im Schlüsselbund') : 'nur durch Dateirechte geschützt (kein Schlüsselbund gefunden)'
  const days = tokenDaysLeft(t.expiresAt, now)
  const exp = days === null ? '' : days <= 0 ? ' · abgelaufen – neuen eintragen' : ` · läuft ab am ${new Date(Date.parse(t.expiresAt!)).toLocaleDateString('de-DE')} (in ${days} ${days === 1 ? 'Tag' : 'Tagen'})`
  return { text: `Token gespeichert (${where})${exp}`, bad: days !== null && days <= 0 }
}

/** Zeile zum letzten Pruefergebnis (rein, testbar). */
export function resultLine(u: UpdateStatus | null): { text: string; bad: boolean } {
  if (!u) return { text: '', bad: false }
  if (u.phase === 'checking') return { text: 'Prüfe …', bad: false }
  const base = u.lastCheckAt ? `Zuletzt geprüft: ${when(u.lastCheckAt)}` : 'Noch nicht geprüft'
  return { text: u.message ? `${base} – ${u.message}` : base, bad: u.lastResult === 'fehler' }
}

/** Abschnitt "Token an die Handy-App geben": verbundene Geraete aus dem Fernzugriff, je ein Knopf (rein darstellend + Klick). */
export function TokenToPhoneView({ tokenSet, st, busy, onSend }: {
  tokenSet: boolean; st: RemoteStatus | null; busy: boolean; onSend: (c: RemoteStatus['clients'][number]) => void
}): React.JSX.Element {
  const clients = st?.clients ?? []
  const warum = !tokenSet ? 'Erst einen Zugang speichern.' : !st?.listening ? 'Erst oben „Zugriff vom Handy“ einschalten und koppeln.' : clients.length === 0 ? 'Kein Handy verbunden. Öffne die Forge-App, sie verbindet sich von selbst.' : null
  return (
    <Opt name="Zugang ans Handy geben" hilfe={warum ?? 'Spart das Abtippen: schickt ihn einmal an genau dieses Handy.'} mehr="Nur über die gekoppelte Verbindung im Heimnetz oder VPN und nur auf deinen Klick. Die App legt ihn in ihrem eigenen Speicher ab und sucht gleich nach Updates." unten={!warum && clients.map((c) => (
      <div key={c.id} className="liste-zeile"><span className="nm">{c.device}</span><span className="dim">{c.address}</span><Button small disabled={busy} onClick={() => onSend(c)}>An Handy senden</Button></div>
    ))} />
  )
}

/** Welle 36: Datum einer Version kurz (TT.MM.JJJJ HH:MM), unbekannt = ''. */
export function versionDate(iso: string): string {
  const t = Date.parse(iso)
  if (!iso || Number.isNaN(t)) return ''
  return new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** Welle 36: Ueberschrift einer Zeile der Versionsliste (rein, testbar). */
export function versionRowTitle(e: UpdateVersionList['builds'][number]): string {
  const d = versionDate(e.date)
  const head = e.title.trim() || e.changes[0] || 'ohne Beschreibung'
  return `Build ${e.build}${d ? ` · ${d}` : ''} · ${head.length > 120 ? `${head.slice(0, 119)}…` : head}`
}

/** Welle 36: Text der Rueckfrage vor dem Installieren einer gewaehlten Version (rein, testbar). */
export function versionConfirmText(e: UpdateVersionList['builds'][number], newestBuild: number, current: AusgabeOderBuild): string {
  const older = vergleicheAusgabe(current, 0) > 0 && vergleicheAusgabe(e, current) < 0
  return [
    older ? `Das ist eine ÄLTERE Version als die laufende (${ausgabeText(current)}).` : '',
    'Forge lädt die Datei, prüft die Prüfsumme, ersetzt die laufende Forge-Datei und startet neu.',
    'Einstellungen, Chats und Daten bleiben erhalten. Eine ältere Version kennt aber neuere Einstellungen nicht: sie werden ignoriert und können beim Speichern in der älteren Version verloren gehen (dann nach der Rückkehr neu setzen).',
    older || e.build < newestBuild ? `Danach bleibt Forge auf Build ${e.build} festgehalten – neuere Versionen werden nicht automatisch angeboten, bis du „Neueste wieder zulassen“ klickst.` : ''
  ].filter(Boolean).join('\n\n')
}

/** Welle 36: "Version auswählen" - Liste der behaltenen Builds (versions.json), eine waehlen und installieren. */
function VersionPicker({ u }: { u: UpdateStatus }): React.JSX.Element {
  const [list, setList] = useState<UpdateVersionList | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [versucht, setVersucht] = useState(false) // Fehler nur dort zeigen, wo geklickt wurde
  const busyPhase = u.phase === 'downloading' || u.phase === 'verifying' || u.phase === 'waiting' || u.phase === 'installing'
  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      const l = await loadUpdateVersions()
      if (l) { setList(l); setSel((s) => (s !== null && l.builds.some((b) => b.build === s) ? s : null)) }
    } finally { setLoading(false) }
  }
  const chosen = list?.builds.find((b) => b.build === sel) ?? null
  const install = async (): Promise<void> => {
    if (!chosen || !list) return
    if (!(await fragen({ titel: `Build ${chosen.build} installieren?`, text: versionConfirmText(chosen, list.newestBuild, u.current), ja: 'Installieren' }))) return
    setVersucht(true)
    let r = await installUpdateVersion(chosen.build, false)
    if (r === 'busy' && await fragen({ titel: 'Ein Auftrag läuft gerade', text: 'Die gewählte Version danach installieren?', ja: 'Danach installieren' })) r = await installUpdateVersion(chosen.build, true)
  }
  return (
    <Opt name="Andere Version" hilfe={u.pinnedBuild ? `Bleibt auf Build ${u.pinnedBuild}. Neuere bietet Forge erst wieder an, wenn du das aufhebst.` : 'Zurück auf eine ältere Version, falls eine neue Probleme macht.'} mehr={`GitHub behält die letzten ${UPDATE_VERSIONS_KEEP} Versionen. Forge lädt die gewählte, prüft sie, tauscht die Datei aus und startet neu. Einstellungen und Daten bleiben. Eine ältere Version hält Forge fest, damit nicht sofort wieder die neueste angeboten wird.`} unten={
      <>
      <div className="acts">
        <Button small disabled={loading || zugangFehlt(u) || u.platform === 'andere'} title={zugangFehlt(u) ? 'Erst einen Zugang eintragen' : undefined} onClick={() => void load()}>{loading ? 'Lädt …' : list ? 'Neu laden' : 'Versionen zeigen'}</Button>
        {chosen && <Button small kind="primary" disabled={busyPhase || chosen.installed || !u.canInstall} title={!u.canInstall ? (u.installHint ?? 'Diese Installation kann sich nicht selbst austauschen.') : chosen.installed ? 'Diese Version läuft gerade' : undefined} onClick={() => void install()}>Diese installieren</Button>}
        {u.pinnedBuild ? <Button small disabled={busyPhase} onClick={() => void unpinUpdate()}>Neueste wieder zulassen</Button> : null}
      </div>
      {list?.message && <div className="muted small">{list.message}</div>}
      {list && list.builds.length > 0 && (
        <div className="upd-versions" role="radiogroup" aria-label="Verfügbare Versionen">
          {list.builds.map((b) => (
            <label key={b.build} className="check-row upd-version-row">
              <input type="radio" name="upd-version" checked={sel === b.build} onChange={() => setSel(b.build)} disabled={busyPhase} />
              <span>
                {versionRowTitle(b)}
                {b.installed && <b> · aktuell installiert</b>}
                {!b.installed && b.build === u.current.build && <span className="muted"> · ohne den Hotfix, der gerade läuft</span>}
                {list.pinnedBuild === b.build && !b.installed && <span className="muted"> · festgehalten</span>}
                {b.build === list.newestBuild && <span className="muted"> · neueste</span>}
              </span>
            </label>
          ))}
        </div>
      )}
      {u.installingBuild ? (
        <div className="small muted">
          {u.phase === 'downloading' ? `Lade Build ${u.installingBuild} … ${u.progress && u.progress.total ? Math.floor((u.progress.received / u.progress.total) * 100) : 0} %`
            : u.phase === 'verifying' ? `Prüfe Build ${u.installingBuild} …`
            : u.phase === 'waiting' ? `Build ${u.installingBuild} geladen – wird nach dem laufenden Auftrag installiert.`
            : u.phase === 'installing' ? `Build ${u.installingBuild} wird installiert, Forge startet neu …` : ''}
          {(u.phase === 'downloading' || u.phase === 'waiting') && <> <Button small onClick={() => void cancelUpdate()}>Abbrechen</Button></>}
        </div>
      ) : null}
      {versucht && u.phase === 'error' && u.message && !u.available && <div className="err small">{u.message}</div>}
      </>} />
  )
}

function TokenToPhone({ tokenSet }: { tokenSet: boolean }): React.JSX.Element {
  const remote = (getApi() as Partial<ReturnType<typeof getApi>>).remote
  const [st, setSt] = useState<RemoteStatus | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!remote) return
    let alive = true
    remote.status().then((s) => { if (alive) setSt(s) }).catch(() => undefined)
    const off = remote.onStatusChanged((s) => setSt(s))
    return () => { alive = false; off() }
  }, [remote])
  const send = (c: RemoteStatus['clients'][number]): void => {
    void fragen({ titel: `Zugang an „${c.device}“ senden?`, text: `${c.address}. Die App kann damit das Projekt Forge auf GitHub nur lesen, nichts ändern. Nur senden, wenn das Handy dir gehört.`, ja: 'Senden' }).then((ja) => {
      if (!ja) return
      setBusy(true)
      void sendUpdateTokenToDevice(c.id).finally(() => setBusy(false))
    })
  }
  return <TokenToPhoneView tokenSet={tokenSet} st={st} busy={busy} onSend={send} />
}

/** Welle 74: „Fest installieren“ - nur, wenn Forge als einzelne Forge.exe laeuft. */
export function FestInstallieren({ u }: { u: UpdateStatus }): React.JSX.Element | null {
  const [versucht, setVersucht] = useState(false)
  if (!u.umzug) return null
  const start = async (): Promise<void> => {
    setVersucht(true)
    if (await installFest(false) === 'busy' && await fragen({ titel: 'Ein Auftrag läuft gerade', text: 'Forge danach fest installieren?', ja: 'Danach installieren' })) await installFest(true)
  }
  const laeuft = !!u.umzug.laeuft
  return (
    <Opt name="Fest installieren" hilfe={u.umzug.patch ? hotfixNurFest(u.umzug.patch) : 'Diese Forge.exe entpackt sich bei jedem Start neu. Installiert startet Forge ohne diese Wartezeit.'} mehr="Forge lädt die Installationsdatei aus demselben Release, prüft sie und installiert sich nur für dich, ohne Administratorrechte, mit Eintrag im Startmenü. Chats, Einstellungen und Gedächtnis bleiben, wo sie sind. Startest du danach die alte Forge.exe, öffnet sich die installierte; löschen kannst du sie, wann du willst." unten={laeuft || (versucht && u.phase === 'error' && !u.available) ? <UpdateFortschritt u={u} total={u.progress?.total ?? 0} /> : undefined}>
      {laeuft
        ? <Button disabled={u.phase !== 'downloading' && u.phase !== 'waiting'} onClick={() => void cancelUpdate()}>Abbrechen</Button>
        : <Button disabled={zugangFehlt(u) || (u.phase !== 'idle' && u.phase !== 'error')} title={zugangFehlt(u) ? 'Erst einen Zugang eintragen' : undefined} onClick={() => void start()}>Installieren</Button>}
    </Opt>
  )
}

/** Welle 76: gleich oben auf der Seite System - welche Version laeuft und der Knopf, um selbst nach einem Update zu suchen. */
export function UpdateSuche(): React.JSX.Element {
  const u = useStore((s) => s.update)
  if (!u) return <Opt name="Version" hilfe="Diese Version kennt die Updates noch nicht." />
  const rl = resultLine(u)
  const cur = u.current
  const kleinePatches = u.platform === 'windows' && u.canInstall && !u.umzug // fest installiert
  const eintragen = u.lastResult === 'ohne-token' || !!u.token.invalid || (!!u.token.unreadable && !u.ohneZugang)
  return (
    <Opt name={<span className="upd-version">Forge {cur.version}, {cur.build > 0 ? ausgabeText(cur) : 'selbst gebaut'}</span>} hilfe={rl.bad ? undefined : zugangFehlt(u) && u.phase !== 'checking' ? ZUGANG_SATZ : rl.text} fehler={rl.bad ? rl.text : null}
      mehr={<>Stand {cur.commit || cur.sha.slice(0, 7) || 'unbekannt'}{cur.builtAt ? `, gebaut ${new Date(cur.builtAt).toLocaleString('de-DE')}` : ''}. {u.canInstall ? `Beim Aktualisieren lädt Forge die neue Datei, prüft sie, ersetzt ${u.target ? `„${u.target}“` : 'die alte'} und startet neu. ${kleinePatches ? 'Bei einem Hotfix ist das nur ein kleiner Teil, rund 2 MB. ' : ''}Läuft ein Auftrag, wartet es auf Wunsch bis danach. Stimmt die Prüfsumme nicht, wird nichts ersetzt.` : u.installHint ?? 'Diese Installation kann sich nicht selbst austauschen.'}{u.dev ? ' Das ist die Entwicklungsumgebung, hier wird nichts ausgetauscht.' : ''}</>}>
      {u.available
        ? <Button kind="primary" onClick={() => openUpdateCard(true)}>{ausgabeText(u.available)} ansehen</Button>
        : <>
            {eintragen && <Button onClick={() => openSettings(true, 'feld:block:updates')}>Zugang eintragen</Button>}
            <Button disabled={u.phase !== 'idle' && u.phase !== 'error'} onClick={() => void checkUpdates()}>{u.phase === 'checking' ? 'Sucht …' : 'Jetzt suchen'}</Button>
          </>}
    </Opt>
  )
}

export default function UpdateSettings(): React.JSX.Element {
  const u = useStore((s) => s.update)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  if (!u) return <Opt name="Version und Zugang" hilfe="Diese Version kennt die Updates noch nicht." />
  const run = async (fn: () => Promise<unknown>): Promise<void> => { setBusy(true); try { await fn() } finally { setBusy(false) } }
  const speichern = (): void => { if (token.trim()) void run(async () => { if (await setUpdateToken(token)) setToken('') }) }
  const tl = tokenLine(u)
  return (
    <>
      <FestInstallieren u={u} />
      <Opt feld name="GitHub für Updates (optional)" hilfe={tl.bad ? undefined : tl.text} fehler={tl.bad ? tl.text : null} mehr={<>
        {ZUGANG_NUR_WENN_PRIVAT} Ist es öffentlich, kommen die Updates ganz ohne Zugang. Bis dahin braucht Forge einen eigenen, der nur lesen darf. So legst du ihn an:{'\n'}
        1. Bei GitHub anmelden und github.com/settings/personal-access-tokens/new öffnen.{'\n'}
        2. Name zum Beispiel „Forge-Update {WIN ? 'Windows' : 'Linux'}“, Ablauf zum Beispiel ein Jahr. Forge erinnert dich vorher.{'\n'}
        3. Resource owner: void-c0de. Repository access: „Only select repositories“, dann Forge auswählen.{'\n'}
        4. Permissions, Repository permissions, Contents: „Read-only“. Sonst nichts anhaken.{'\n'}
        5. „Generate token“ klicken, kopieren (er beginnt mit github_pat_) und hier einfügen.{'\n'}
        Er liegt {WIN ? 'verschlüsselt mit deiner Windows-Anmeldung' : 'verschlüsselt im Schlüsselbund'} auf diesem PC und geht nur an GitHub.
      </>}>
        <input type="password" aria-label="GitHub für Updates" value={token} placeholder={u.token.set ? 'neuen einfügen' : 'github_pat_…'} spellCheck={false} autoComplete="off" onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); speichern() } }} />
        {token.trim() ? <Button disabled={busy} onClick={speichern}>Übernehmen</Button> : u.token.set ? <Nachfrage disabled={busy} frage="Zugang entfernen?" ja="Entfernen" onJa={() => void run(() => setUpdateToken(''))}>Entfernen</Nachfrage> : null}
      </Opt>
      <TokenToPhone tokenSet={u.token.set && !u.token.unreadable} />
      <VersionPicker u={u} />
    </>
  )
}
