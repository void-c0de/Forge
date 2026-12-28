// Fernzugriff: Verdrahtung von RemoteServer (remote.ts) mit Einstellungen, IPC-Handlern und Broadcast (Electron-Seite).
import { ipcMain, powerMonitor } from 'electron'
import { z } from 'zod'
import { IPC } from '../core/ipc-channels'
import type { KopplungsFrage, RemoteStatus, Settings } from '../core/types'
import { codeLesbar } from '../core/remote-sicher'
import { addSink, handlers } from './bus'
import { RemoteServer, isPrivateAddress, koppelErlaubt, newToken } from './remote'
import { neuePcId } from './remote-anmeldung'
import { KopplungsDienst } from './kopplung'
import { Ansage } from './finden'
import { notifyKopplung } from './notify'
import { loadSettings, saveSettings } from './settings'
import { broadcast } from './services'
import { pendingAskList, pendingPermissions, steerStand } from './runs'
import { sendTokenToDevice } from './updater-wire'
import { handySeiten } from './handy-dienste'

// Koppeln per Antippen: Dialog in den Fenstern (nie an die App, FORWARD_EVENTS), Systemmeldung, wenn Forge nicht vorn ist
const kopplung = new KopplungsDienst({
  token: () => { const r = loadSettings().remote; return r.enabled ? r.token : '' },
  wege: () => remoteServer.wege(),
  istPrivat: koppelErlaubt,
  onViele: (adresse) => remoteServer.vieleVersuche(adresse),
  frage: (f: KopplungsFrage | null) => {
    broadcast(IPC.REMOTE_PAIR_ASK, f)
    if (f) notifyKopplung(`${f.geraet} möchte sich verbinden`, `Steht dort auch ${codeLesbar(f.code)}? Zum Antworten Forge öffnen.`)
  },
  log: (m) => console.log(m)
})
const ansage = new Ansage({ istPrivat: isPrivateAddress, log: (m) => console.log(m), onStatus: () => broadcastStatus(remoteServer.status()) })

export const remoteServer: RemoteServer = new RemoteServer({
  getSettings: () => loadSettings() as unknown as ReturnType<ConstructorParameters<typeof RemoteServer>[0]['getSettings']>,
  handlers,
  broadcast,
  pendingPermissions,
  pendingAsks: pendingAskList, // Welle 21
  pendingSteers: steerStand,
  onStatus: (s) => { broadcastStatus(s); if (!s.enabled || !s.clients.length) handySeiten.alleZu() }, // aus oder niemand verbunden: keine Webseite laeuft weiter
  log: (m) => console.log(m),
  kopplung,
  ansage
})
addSink((ch, p) => remoteServer.forward(ch, p))

// Status nur an Desktop-Fenster (enthaelt den Kopplungs-Link mit Token); FORWARD_EVENTS laesst ihn fuer die App ohnehin weg.
function broadcastStatus(s: RemoteStatus): void {
  broadcast(IPC.REMOTE_STATUS_CHANGED, s)
}

function saveRemote(patch: Partial<Settings['remote']>): void {
  const cur = loadSettings()
  saveSettings({ ...cur, remote: { ...cur.remote, ...patch } })
}

/** Feste Kennung einmal erzeugen; sie bleibt auch bei neuem Token. Im gemeinsamen Datenordner (Windows + Linux) gilt fuer beide
 *  Systeme dieselbe Kennung und derselbe Token - fuer das Handy ist es ein PC. */
function pcIdSichern(): void {
  const r = loadSettings().remote
  if (r.enabled && !r.pcId) saveRemote({ pcId: neuePcId() })
}

let wacht = false
export function registerRemoteIpc(): void {
  if (!wacht) {
    wacht = true
    try { powerMonitor.on('resume', () => { remoteServer.netzPruefen(true); setTimeout(() => remoteServer.netzPruefen(true), 5_000) }) } catch { /* nicht auf jedem System */ }
  }
  ipcMain.handle(IPC.REMOTE_PAIR_STATE, () => kopplung.offen())
  ipcMain.handle(IPC.REMOTE_PAIR_REPLY, (_e, o: unknown) => {
    const { id, erlauben } = z.object({ id: z.string(), erlauben: z.boolean() }).parse(o)
    return kopplung.antworte(id, erlauben)
  })
  ipcMain.handle(IPC.REMOTE_STATUS, () => remoteServer.status())
  ipcMain.handle(IPC.REMOTE_SET_ENABLED, async (_e, on: unknown) => {
    const enabled = z.boolean().parse(on)
    const cur = loadSettings().remote
    saveRemote({ enabled, ...(enabled && !cur.token ? { token: newToken() } : {}) })
    pcIdSichern()
    const st = await remoteServer.apply()
    broadcastStatus(st)
    return st
  })
  ipcMain.handle(IPC.REMOTE_NEW_TOKEN, async () => {
    saveRemote({ token: newToken() })
    remoteServer.disconnectAll()
    const st = remoteServer.status()
    broadcastStatus(st)
    return st
  })
  ipcMain.handle(IPC.REMOTE_KICK, (_e, id: unknown) => {
    remoteServer.kick(z.string().parse(id))
    return remoteServer.status()
  })
  // Welle 15: Update-Token an genau ein verbundenes Handy (nur auf Klick am PC; nur Heimnetz/VPN)
  ipcMain.handle(IPC.UPDATE_SEND_TOKEN, (_e, o: unknown) => sendTokenToDevice(o, (id, ch, p) => remoteServer.pushToDevice(id, ch, p)))
}

/** Einstellungen gespeichert: Fernzugriff-Bereich nur ueber Port/lanOnly aendern (enabled/token nur ueber REMOTE_*). */
export function keepRemoteSecrets(next: unknown): unknown {
  if (!next || typeof next !== 'object') return next
  const cur = loadSettings().remote
  const n = next as Record<string, unknown>
  const r = (n['remote'] && typeof n['remote'] === 'object' ? n['remote'] : {}) as Record<string, unknown>
  return { ...n, remote: { ...cur, ...(typeof r['port'] === 'number' ? { port: r['port'] } : {}), ...(typeof r['lanOnly'] === 'boolean' ? { lanOnly: r['lanOnly'] } : {}) } }
}

export async function applyRemote(): Promise<void> {
  try { pcIdSichern(); await remoteServer.apply() } catch (e) { console.log(`[remote] ${(e as Error).message}`) }
}
