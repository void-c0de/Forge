// Sperren fuer jedes Fenster, in dem eine fremde Seite laeuft: Vorschau am PC, Seite und Seitenbild fuers Handy, Pruef-Fenster von
// browser_check. Dass eine Seite nichts im Internet abruft, regeln die Sitzungen (webRequest und Proxy, preview-guard.ts). Daran vorbei gehen
// zwei Wege, die hier zu sind: Fragen nach Namen (dns-prefetch, Adressen in WebRTC) und UDP ueber WebRTC. Ohne Electron-Import (testbar).
import type { WebContents } from 'electron'
import type { CommandLineLike } from './blink'

/**
 * Forge laedt nur Adressen von diesem PC und - beim Pruefen - aus dem Heimnetz, und die sind Zahlen (core/local-url.ts). Einen Namen nachschlagen
 * muss sein Chromium also nie. Jede Frage danach ginge an einen fremden Server und koennte im Namen selbst Daten mitnehmen
 * („geheim.fremd.example“). Darum gibt es keinen Namen ausser localhost. Ausgenommen sind Adressen: vier Teile mit einer Ziffer am Ende (kein
 * Name im Internet endet so) und alles mit Doppelpunkt. Das Muster kennt nur „*“; „?“ passt in diesem Schalter auf nichts.
 */
export const NAMEN_REGEL = ['MAP * ~NOTFOUND', 'EXCLUDE localhost', 'EXCLUDE *.localhost', ...[...'0123456789'].map((z) => `EXCLUDE *.*.*.*${z}`), 'EXCLUDE *:*'].join(', ')

/** Vor app.whenReady() aufrufen. */
export const sperreNamen = (cmd: CommandLineLike): void => cmd.appendSwitch('host-resolver-rules', NAMEN_REGEL)

/** Fuer jedes dieser Fenster gleich nach dem Anlegen (unsichtbare: alsNebenfenster in forge-fenster.ts, Vorschau: preview-guard.ts): WebRTC nie an der Sperre der Sitzung vorbei. */
export const schotteFensterAb = (wc: WebContents): void => wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')

/** Proxy, hinter dem nichts ist: Was nicht zu den erlaubten Adressen gehoert, kommt nirgends an. */
export const INS_LEERE = { mode: 'fixed_servers', proxyRules: 'http=127.0.0.1:9;https=127.0.0.1:9' } as const
