// Eine HTML-Datei ohne Skripte und ohne Internet ansehen (Datei-Ansicht, components/panel/Datei.tsx). Die echte Seite mit Skripten zeigt der
// Reiter „Vorschau“ (components/panel/Vorschau.tsx).
import React, { useEffect, useMemo, useState } from 'react'
import { buildPreviewDoc, loadPreviewCss, stylesheetHrefs } from '../lib/htmlpreview'
import { getApi } from '../state/api'

/**
 * Welle 14 Teil 3: HTML-Live-Vorschau - sandboxed iframe (sandbox="": keine Skripte, Formulare, Popups, kein Zugriff auf Forge)
 * mit srcdoc. Verlinktes CSS aus dem Projekt wird eingebettet; aendert der Lauf die Datei (oder ihr CSS), laedt die Vorschau neu.
 */
export function HtmlPreview({ html, path, sessionId, rev = 0 }: { html: string; path: string; sessionId: string | null; rev?: number }): React.JSX.Element {
  const [css, setCss] = useState<Record<string, string>>({})
  // rev: jedes Neuladen (↻ bzw. Aenderung im Lauf) liest das CSS neu - auch wenn der HTML-Text gleich blieb (nur CSS geaendert)
  useEffect(() => {
    let alive = true
    if (!sessionId || !stylesheetHrefs(html).length) { setCss({}); return }
    void loadPreviewCss(html, path, async (rel) => (await getApi().files.read({ sessionId, path: rel })).content).then((map) => { if (alive) setCss(map) })
    return () => { alive = false }
  }, [html, path, sessionId, rev])
  const doc = useMemo(() => buildPreviewDoc(html, css), [html, css])
  return (
    <iframe
      className="html-preview"
      title={`Vorschau von ${path}`}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={doc}
    />
  )
}
