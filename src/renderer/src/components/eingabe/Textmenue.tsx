// Rechtsklick auf Text, ein Baustein fuer das ganze Fenster: in Eingabefeldern Ausschneiden, Kopieren, Einfügen, Alles auswählen (im Textfeld der
// Nachricht auch „Als Vorlage speichern …“), im Verlauf Kopieren und Zitieren. Rechtsklick auf Dateien, Links und eigene Menues bleibt dort.
import React, { useEffect, useState } from 'react'
import { toast } from '../../state/store'
import { zitiere, bereichVon } from '../zitat/Zitieren'
import { markierung } from '../../lib/zitatstelle'
import { addTemplate } from '../../state/templates'
import { suggestTemplateName } from '../../lib/templates'
import { copyText } from '../Markdown'
import ContextMenu from '../ui/ContextMenu'
import Popover from '../ui/Popover'

type Feld = HTMLTextAreaElement | HTMLInputElement
type Offen = { x: number; y: number } & ({ art: 'feld'; feld: Feld; von: number; bis: number } | { art: 'text'; text: string; auswahl: boolean; bereich?: Range | null })

const TEXTFELD = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="number"]'

/** Was liegt unter der Maus? null = hier kein Textmenue. */
export function textUnter(ziel: Element, auswahl: string): { art: 'feld'; feld: Feld } | { art: 'text'; text: string; auswahl: boolean; bereich?: Range | null } | null {
  const feld = ziel.closest<Feld>(TEXTFELD)
  if (feld) return { art: 'feld', feld }
  if (ziel.closest('[data-file-path], .file-link[data-path], a[href], .side, .pop, button')) return null
  const verlauf = ziel.closest('.chat')
  if (auswahl.trim() && (verlauf || ziel.closest('.dialog, .pan'))) return { art: 'text', text: auswahl.trim(), auswahl: true, bereich: markierung(true)?.cloneRange() ?? null }
  const block = verlauf ? ziel.closest<HTMLElement>('.bubble, .md, pre') : null
  const text = block?.innerText?.trim() ?? block?.textContent?.trim()
  return text ? { art: 'text', text, auswahl: false, bereich: bereichVon(block!) } : null
}

/** Text an der Stelle einsetzen, so dass Strg Z ihn zurueckholt und React die Aenderung mitbekommt. */
function einsetzen(feld: Feld, von: number, bis: number, text: string): void {
  feld.focus()
  feld.setSelectionRange(von, bis)
  if (typeof document.execCommand === 'function' && document.execCommand('insertText', false, text)) return
  feld.setRangeText(text, von, bis, 'end')
  feld.dispatchEvent(new Event('input', { bubbles: true }))
}

export default function TextmenueHost(): React.JSX.Element | null {
  const [o, setO] = useState<Offen | null>(null)
  const [vorlage, setVorlage] = useState<{ x: number; y: number; text: string } | null>(null)
  useEffect(() => {
    const auf = (e: MouseEvent): void => {
      if (e.defaultPrevented || !(e.target instanceof Element)) return
      const t = textUnter(e.target, window.getSelection()?.toString() ?? '')
      if (!t) return
      e.preventDefault()
      const taste = e.clientX === 0 && e.clientY === 0 // Kontextmenue-Taste
      const r = e.target.getBoundingClientRect()
      const an = taste ? { x: r.left + 12, y: r.top + 12 } : { x: e.clientX, y: e.clientY }
      setO(t.art === 'feld' ? { ...an, ...t, von: t.feld.selectionStart ?? 0, bis: t.feld.selectionEnd ?? 0 } : { ...an, ...t })
    }
    document.addEventListener('contextmenu', auf)
    return () => document.removeEventListener('contextmenu', auf)
  }, [])

  if (vorlage) return <VorlageNeu {...vorlage} onClose={() => setVorlage(null)} />
  if (!o) return null
  const zu = (): void => setO(null)
  if (o.art === 'text') {
    return (
      <ContextMenu at={o} label="Text" onClose={zu} entries={[
        { icon: 'note', label: o.auswahl ? 'Kopieren' : 'Alles kopieren', keys: o.auswahl ? 'Strg C' : undefined, run: () => void copyText(o.text) },
        ...(o.bereich ? [{ icon: 'zit' as const, label: 'Zitieren', hint: 'An deine nächste Nachricht hängen, mit Notiz und Bildern', run: () => { zitiere(o.bereich!) } }] : [])
      ]} />
    )
  }
  const { feld, von, bis } = o
  const wahl = feld.value.slice(von, bis)
  const fest = feld.readOnly || feld.disabled
  const einfuegen = async (): Promise<void> => {
    let text = ''
    try { text = await navigator.clipboard.readText() } catch { toast('Einfügen ging nur mit Strg V.', 'error'); return }
    // wie Strg V: das Textfeld entscheidet selbst (grosse Texte werden zum Chip)
    feld.focus()
    feld.setSelectionRange(von, bis)
    if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
      const cd = new DataTransfer()
      cd.setData('text/plain', text)
      if (!feld.dispatchEvent(new ClipboardEvent('paste', { clipboardData: cd, bubbles: true, cancelable: true }))) return
    }
    if (text) einsetzen(feld, von, bis, text)
  }
  const nachricht = !!feld.closest('.composer .feld')
  return (
    <ContextMenu at={o} label="Text" onClose={zu} entries={[
      { label: 'Ausschneiden', keys: 'Strg X', disabled: !wahl || fest, run: () => { void copyText(wahl); einsetzen(feld, von, bis, '') } },
      { label: 'Kopieren', keys: 'Strg C', disabled: !wahl, run: () => void copyText(wahl) },
      { label: 'Einfügen', keys: 'Strg V', disabled: fest, run: () => void einfuegen() },
      { label: 'Alles auswählen', keys: 'Strg A', disabled: !feld.value, run: () => { feld.focus(); feld.select() } },
      ...(nachricht && feld.value.trim() && !feld.value.startsWith('/') ? [{ sep: true as const }, { label: 'Als Vorlage speichern …', hint: 'Später mit /vorlage wieder einfügen', run: () => setVorlage({ x: o.x, y: o.y, text: feld.value.trim() }) }] : [])
    ]} />
  )
}

function VorlageNeu({ x, y, text, onClose }: { x: number; y: number; text: string; onClose: () => void }): React.JSX.Element {
  const [name, setName] = useState(() => suggestTemplateName(text))
  const speichern = async (): Promise<void> => {
    const n = name.trim()
    if (n && await addTemplate(n, text)) { toast(`Vorlage gespeichert. Abrufen mit /vorlage ${n}`, 'success'); onClose() }
  }
  return (
    <Popover anchor={{ x, y }} onClose={onClose} role="dialog" label="Als Vorlage speichern">
      <div className="vorlage-neu">
        <input autoFocus value={name} maxLength={80} aria-label="Name der Vorlage" placeholder="Name der Vorlage" title="Unter diesem Namen findest du sie mit /vorlage wieder" onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void speichern() } }} />
        <button type="button" className="btn primary" disabled={!name.trim()} onClick={() => void speichern()}>Speichern</button>
      </div>
    </Popover>
  )
}
