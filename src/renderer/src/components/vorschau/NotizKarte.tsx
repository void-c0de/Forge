// Vorschau im Chat: eine Notiz als Nachricht (Name der Stelle, darunter der Wunsch; Klick springt zur Marke) und ein Screenshot, den der
// Benutzer aus der Vorschau in den Chat gelegt hat, als gewoehnliche Schritt-Zeile.
import React from 'react'
import type { ChatMessage } from '../../../../core/types'
import { notizAusName } from '../../../../core/notizen'
import { SCREENSHOT_TAG, splitUserContent } from '../../../../core/prompts/harness-display'
import { zeigeNotiz } from '../../state/vorschau'
import { Icon } from '../ui/Icon'
import { BildGitter } from '../schritte/Bilder'
import { Zeile } from '../schritte/Zeile'
import { NotizBild } from './Faden'

/** Gehoert die Nachricht zu einer Notiz auf der Webseite? */
export function notizVon(msg: ChatMessage): { id: number; n: string; text: string } | null {
  if (msg.role !== 'user' || (!msg.attachments?.length && !msg.content.includes('\n\n[Anhang: Notiz '))) return null
  const p = splitUserContent(msg.content)
  for (const name of [...(msg.attachments ?? []), ...p.attachments.map((a) => a.name)]) { const n = notizAusName(name); if (n) return { ...n, text: p.text } }
  return null
}

export function NotizKarte({ msg, notiz }: { msg: ChatMessage; notiz: { id: number; n: string; text: string } }): React.JSX.Element {
  // Der Ausschnitt ist nur fuer das Modell; ein eigenes Bild des Benutzers gehoert zu seiner Nachricht
  const bilder = (msg.images ?? []).filter((b) => !/^Ausschnitt \d+\./.test(b.name))
  return (
    <button type="button" className="bubble no" title={`Notiz ${notiz.id} auf der Webseite. Klick zeigt die Stelle in der Vorschau. Forge hat dazu Element, Text, Aussehen${(msg.images?.length ?? 0) > bilder.length ? ', einen Ausschnitt als Bild' : ''} und, wenn bekannt, die Quelldatei bekommen.`} onClick={() => zeigeNotiz(notiz.id)}>
      <span className="nh"><Icon name="aim" size={14} />{notiz.n}</span>
      <span>{notiz.text}</span>
      {bilder.map((b) => <NotizBild key={b.file} img={b} />)}
    </button>
  )
}

export const istScreenshot = (m: ChatMessage): boolean => m.role === 'user' && !!m.images?.length && m.content.startsWith(SCREENSHOT_TAG)
export function ScreenshotZeile({ msg }: { msg: ChatMessage }): React.JSX.Element {
  const bilder = msg.images ?? []
  return <Zeile symbol="cam" verb="Screenshot" ziel={msg.content.slice(SCREENSHOT_TAG.length).trim()} klein bilder={bilder} titel="Von dir aus der Vorschau in den Chat gelegt. Forge sieht das Bild mit deiner nächsten Nachricht, wenn das Modell Bilder versteht.">{() => <BildGitter bilder={bilder} />}</Zeile>
}
