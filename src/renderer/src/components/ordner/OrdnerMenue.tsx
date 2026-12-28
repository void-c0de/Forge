// Menü eines Ordners (Rechtsklick im Dateibaum, Klick in der Projektleiste): Recht ändern, zum Hauptordner machen, herausnehmen.
import React from 'react'
import type { FolderInfo } from '../../../../core/types'
import type { Anchor } from '../ui/Popover'
import type { Placement } from '../../lib/place'
import Menu, { type MenuEntry } from '../ui/Menu'
import { hauptordner, raus, setzeRecht, zeigeImExplorer, useBereich, type Bereich } from '../../state/ordner'
import { toast, useStore } from '../../state/store'
import { copyText } from '../Markdown'

export async function kopierePfad(path: string): Promise<void> {
  toast(await copyText(path) ? 'Pfad kopiert' : 'Kopieren ging nicht – die Zwischenablage ist gesperrt.', 'info')
}
/** haupt = der erste Ordner: Er lässt sich weder sperren noch herausnehmen (nur in einem neuen Chat ohne Projekt). */
export function ordnerEintraege(f: FolderInfo, b: Bereich, neuerChat: boolean): MenuEntry[] {
  const lose = !b.project && neuerChat
  const imChat = !neuerChat
  return [
    { head: f.path },
    ...(!f.main ? [
      { label: 'Nur lesen', checked: f.access === 'lesen', hint: 'Forge schaut hinein, ändert hier aber nichts. Nennt ein Befehl den Ordner, fragt es vorher; was ein Skript von sich aus tut, sieht es nicht.', run: () => void setzeRecht(f, 'lesen') },
      { label: 'Darf ändern', checked: f.access === 'aendern', hint: 'Forge darf auch hier Dateien ändern. Befehle laufen trotzdem im Hauptordner – ein Befehl kann technisch überall hin, dafür gelten die Befehls-Regeln.', run: () => void setzeRecht(f, 'aendern') },
      ...(b.project || lose ? [{ icon: 'folder' as const, label: 'Zum Hauptordner machen', hint: imChat ? 'Neue Chats dieses Projekts bauen dann hier. Dieser Chat bleibt in seinem Ordner.' : 'Hier baut Forge dann, hier laufen die Befehle.', run: () => void hauptordner(f) }] : []),
      { sep: true as const }
    ] : []),
    { icon: 'clip', label: 'Pfad kopieren', run: () => void kopierePfad(f.path) },
    { icon: 'bg', label: 'Im Explorer zeigen', run: () => void zeigeImExplorer(f.path) },
    ...(!f.main || lose ? [{ sep: true as const }, { icon: 'x' as const, label: b.project ? 'Aus dem Projekt nehmen' : 'Aus dem Chat nehmen', hint: 'Der Ordner selbst bleibt, wie er ist.', run: () => void raus(f) }] : [])
  ]
}

export default function OrdnerMenue({ ordner, anchor, placement, focus, onClose }: { ordner: FolderInfo; anchor: Anchor; placement?: Placement; focus?: 'item' | 'panel'; onClose: () => void }): React.JSX.Element {
  const b = useBereich()
  const neu = useStore((s) => !s.session)
  return <Menu anchor={anchor} placement={placement} focus={focus} label={`Ordner ${ordner.name}`} className="ordner-menue" onClose={onClose} entries={ordnerEintraege(ordner, b, neu)} />
}
