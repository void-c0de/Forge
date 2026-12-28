// Rueckfrage in einem ruhigen Fenster statt window.confirm: await fragen({ titel, text, ja }). Enter bestaetigt (mit vorsicht: bricht ab), Esc bricht ab.
import React, { useEffect, useRef, useState } from 'react'
import Dialog from './Dialog'
import { Button } from './Button'

export interface Frage { titel: string; text?: string; ja: string; nein?: string; /** etwas geht verloren */ weg?: boolean; /** Fokus auf „Abbrechen“: ein Enter zu viel überschreibt nichts */ vorsicht?: boolean }
type Offen = Frage & { antwort: (ja: boolean) => void }
let zeigen: ((f: Offen | null) => void) | null = null

export function fragen(f: Frage): Promise<boolean> {
  if (!zeigen) return Promise.resolve(typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm([f.titel, f.text].filter(Boolean).join('\n\n')) : false)
  return new Promise((ok) => zeigen!({ ...f, antwort: ok }))
}

export default function FrageHost(): React.JSX.Element | null {
  const [f, setF] = useState<Offen | null>(null)
  const ja = useRef<HTMLButtonElement>(null)
  const nein = useRef<HTMLButtonElement>(null)
  useEffect(() => { zeigen = setF; return () => { zeigen = null } }, [])
  useEffect(() => { if (f) (f.vorsicht ? nein : ja).current?.focus() }, [f])
  if (!f) return null
  const ende = (a: boolean): void => { setF(null); f.antwort(a) }
  return (
    <Dialog size="small" title={f.titel} onClose={() => ende(false)} actions={<><Button btnRef={nein} onClick={() => ende(false)}>{f.nein ?? 'Abbrechen'}</Button><Button btnRef={ja} kind={f.weg ? 'danger' : 'primary'} onClick={() => ende(true)}>{f.ja}</Button></>}>
      {f.text && <div className="dialog-body"><p className="frage-text">{f.text}</p></div>}
    </Dialog>
  )
}
