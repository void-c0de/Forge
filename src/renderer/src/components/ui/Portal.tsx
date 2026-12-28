import React from 'react'
import { createPortal } from 'react-dom'

/** Ans Ende von <body> haengen (nie von einer Liste mit Bildlauf abgeschnitten). Ohne Dokument (Test-Rendern) an Ort und Stelle. */
export default function Portal({ children }: { children: React.ReactNode }): React.JSX.Element {
  if (typeof document === 'undefined' || !document.body) return <>{children}</>
  return createPortal(children, document.body) as unknown as React.JSX.Element
}
