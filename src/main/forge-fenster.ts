// Welche Fenster sind Forge? Daneben laufen kurz oder laenger Fenster, die nie zu sehen sind: die Webseite fuers Handy (handy-seite.ts), ihr Bild
// (handy-dienste.ts) und die Pruefung im Browser (browser-check.ts). In ihnen steckt eine fremde Seite. Sie duerfen weder nach vorn geholt werden
// noch Nachrichten aus Forge bekommen (Chats, Einstellungen), und sie halten Forge nicht am Leben, wenn sein letztes Fenster zugeht.
import { BrowserWindow } from 'electron'
import { schotteFensterAb } from './fenster-sperre'

const neben = new WeakSet<BrowserWindow>()
/** Dieses Fenster gehoert nicht zur Oberflaeche; darin steckt eine fremde Seite, die nichts nach draussen schickt (fenster-sperre.ts). */
export function alsNebenfenster(w: BrowserWindow): BrowserWindow { neben.add(w); schotteFensterAb(w.webContents); return w }
/** Offene Fenster mit der Oberflaeche von Forge. */
export const forgeFenster = (): BrowserWindow[] => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && !neben.has(w))
/** Das Fenster geht zu: war es das letzte von Forge, gehen die unsichtbaren mit, sonst liefe Forge ohne Fenster weiter. */
export function raeumeNebenfenster(zu: BrowserWindow): void {
  if (forgeFenster().some((w) => w !== zu)) return
  for (const w of BrowserWindow.getAllWindows()) if (w !== zu && !w.isDestroyed()) w.destroy()
}
