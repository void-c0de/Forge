// Inhalt eines Fensters von unten, aus dem man zitieren kann (Schritt, Gedanke, Datei, Unterschied). Der Knopf „Zitieren“ ist derselbe wie im
// Verlauf (components/ZitatKnopf.tsx); was schon zitiert ist, bleibt hier markiert.
import { useRef, type ReactNode } from 'react'
import type { ZitatArt } from '../../../src/core/zitat'
import { useZitate } from '../lib/zitat'
import { useStore } from '../state/store'
import { useFensterMarken } from './ZitatKarten'

/** n = Zeitstempel der Nachricht, zu der ein Schritt gehoert; lauf = Auftrag, dessen Unterschied gezeigt wird. */
export function Zitierbar({ art, name, n, lauf, children }: { art: ZitatArt; name?: string; n?: number; lauf?: string; children: ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const id = useStore((s) => s.session?.id)
  useFensterMarken(useZitate(id), ref, (z) => z.art === art && (z.name ?? '') === (name ?? '') && (n === undefined || z.stelle?.n === n))
  return <div ref={ref} data-zitat-raum="fenster" data-zitat-art={art} data-zitat-name={name} data-zitat-n={n} data-zitat-lauf={lauf}>{children}</div>
}
