// Gegenpruefung F4: "Prüftests verwalten" (Einstellungen › Qualität) - Prueftests des Projekts des offenen Chats mit Zustand,
// Verwerfen einzelner Tests, Aenderung uebernehmen (z. B. nach CRLF/von Hand bearbeitet), alles zuruecksetzen.
import { Button } from './ui/Button'
import { Nachfrage } from './einstellungen/Zeilen'
import React, { useCallback, useEffect, useState } from 'react'
import type { PrueferTestInfo } from '../../../core/types'
import { useStore, toast, errText } from '../state/store'
import { getApi } from '../state/api'

const STATE_TEXT: Record<PrueferTestInfo['state'], string> = {
  ok: 'unverändert',
  geaendert: 'verändert (läuft nicht mit)',
  fehlt: 'gelöscht (läuft nicht mit)',
  fremd: 'nicht vom Prüfer (läuft nicht mit)'
}

export default function PrueferTests(): React.JSX.Element {
  const sessionId = useStore((s) => s.session?.id ?? null)
  const [data, setData] = useState<{ cwd: string; tests: PrueferTestInfo[] } | null>(null)
  const [open, setOpen] = useState(false)
  const load = useCallback(async () => {
    if (!sessionId) return setData(null)
    try {
      setData((await getApi().pruefer.tests({ sessionId })) ?? null)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }, [sessionId])
  useEffect(() => {
    if (open) void load()
  }, [open, load])
  const act = async (action: 'discard' | 'accept' | 'reset', file?: string): Promise<void> => {
    if (!sessionId) return
    try {
      const ok = await getApi().pruefer.testsAction({ sessionId, action, ...(file ? { file } : {}) })
      if (!ok) toast('Das hat nicht geklappt.', 'error')
    } catch (e) {
      toast(errText(e), 'error')
    }
    void load()
  }
  return (
    <div className="pruefer-tests">
      <Button small aria-expanded={open} title="Für das Projekt des offenen Chats" onClick={() => setOpen(!open)}>{open ? 'Ausblenden' : 'Anzeigen'}</Button>
      {open && !sessionId && <p className="hint">Erst einen Chat mit Projekt öffnen.</p>}
      {open && sessionId && data && (
        <div className="pruefer-tests-list">
          <div className="muted small">Projekt: <code className="mono">{data.cwd}</code></div>
          {data.tests.length === 0 && <p className="hint">In diesem Projekt gibt es noch keine.</p>}
          <ul>
            {data.tests.map((t) => (
              <li key={t.name}>
                <code className="mono">{t.file}</code> – {STATE_TEXT[t.state]}{' '}
                {t.state !== 'ok' && t.state !== 'fehlt' && (
                  <button type="button" className="sbtn" title="Den jetzigen Inhalt als neuen Prüftest übernehmen – er läuft wieder bei jeder Prüfung mit" onClick={() => void act('accept', t.file)}>Übernehmen</button>
                )}
                {t.state === 'fehlt' && (
                  <button type="button" className="sbtn" title="Den gelöschten Test endgültig vergessen" onClick={() => void act('accept', t.file)}>Vergessen</button>
                )}
                <button type="button" className="sbtn" title="Test löschen; er läuft nicht mehr mit" onClick={() => void act('discard', t.file)}>Verwerfen</button>
              </li>
            ))}
          </ul>
          {data.tests.length > 0 && (
            <Nachfrage frage="Alle Tests der zweiten Prüfung löschen?" ja="Löschen" onJa={() => void act('reset')}>Alle löschen</Nachfrage>
          )}
        </div>
      )}
    </div>
  )
}
