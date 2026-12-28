// Welle 14 Teil 2 (Punkt 5): /init - Vorschlag fuer die FORGE.md des Projekts ansehen, bearbeiten und freigeben.
// Forge schreibt die Datei erst nach "Speichern"; vorher aendert sich nichts (auch nicht der Prompt des Modells).
import React, { useEffect, useState } from 'react'
import { useStore, openInitDialog, saveInitDraft } from '../state/store'
import Dialog from './ui/Dialog'

export default function InitDialog(): React.JSX.Element | null {
  const draft = useStore((s) => s.initDraft)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setText(draft?.draft ?? '') }, [draft])
  if (!draft) return null
  const save = async (): Promise<void> => {
    setBusy(true)
    try { await saveInitDraft(text) } finally { setBusy(false) }
  }
  return (
    <Dialog className="w14-init-dialog" label="FORGE.md für dieses Projekt" title={draft.exists ? 'FORGE.md aktualisieren' : 'FORGE.md anlegen'} note={<span className="mono" title={draft.path}>{draft.path}</span>}
      busy={busy} keepOnBackdrop={text !== draft.draft} closeTitle="Schließen ohne zu speichern (Esc)" onClose={() => openInitDialog(null)}
      actions={(
        <>
          <span className="muted small">Gilt ab dem nächsten Auftrag. Das Modell bekommt nur den neuen Text dazu, der Chat wird nicht neu gelesen.</span>
          <button type="button" className="btn" disabled={busy} onClick={() => openInitDialog(null)} title="Nichts speichern">Abbrechen</button>
          <button type="button" className="btn primary" disabled={busy || !text.trim()} onClick={() => void save()} title="FORGE.md mit diesem Inhalt im Projektordner speichern">
            {busy ? 'Speichert …' : 'Speichern'}
          </button>
        </>
      )}>
      <div className="dialog-body">
        <p className="hint">
          Vorschlag aus Projektstruktur, erkanntem Prüfbefehl{draft.verifyCommand ? ` (${draft.verifyCommand})` : ''} und Repo-Karte. Forge lädt die FORGE.md in
          jeden Auftrag dieses Projekts. Prüfe und ergänze den Text (z. B. unter „Fallen und Stil“) – gespeichert wird erst mit „Speichern“.
          {draft.exists && ' Deine eigenen Abschnitte und „Gelernt (Forge)“ bleiben erhalten; ersetzt werden nur die Abschnitte, die /init erzeugt (Prüfbefehl, Projekt, Struktur, Wichtige Module).'}
        </p>
        <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} disabled={busy} aria-label="Inhalt der FORGE.md (bearbeitbar)"
          title="Markdown. Abschnitte mit „## “. Was hier steht, liest das Modell bei jedem Auftrag in diesem Projekt." />
      </div>
    </Dialog>
  )
}
