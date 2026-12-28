// Reiter „Dateien“ im Seitenfenster: Dateien, die Forge in diesem Chat gelesen oder geaendert hat. Erscheint erst, wenn man ihn oeffnet.
import React, { useMemo } from 'react'
import { useStore, openFile } from '../../state/store'
import { PATH_RE } from '../../lib/paths'
import { Icon } from '../ui/Icon'

export default function FilesPanel(): React.JSX.Element {
  const outputs = useStore((s) => s.toolOutputs)
  const session = useStore((s) => s.session)
  const files = useMemo(() => {
    const map = new Map<string, { path: string; kind: 'gelesen' | 'geändert'; at: number }>()
    const fromSession = session?.messages.flatMap((m) => m.toolCalls ?? []) ?? []
    const add = (name: string, args: Record<string, unknown>, at: number): void => {
      const p = typeof args.path === 'string' ? args.path : ''
      if (!p || !PATH_RE.test(p)) return
      const kind = name === 'write_file' || name === 'edit_file' || name === 'multi_edit' ? 'geändert' : 'gelesen'
      const prev = map.get(p)
      if (!prev || prev.kind !== 'geändert') map.set(p, { path: p, kind: prev?.kind === 'geändert' ? 'geändert' : kind, at })
    }
    fromSession.forEach((c) => add(c.name, c.arguments ?? {}, 0))
    outputs.forEach((t) => add(t.name, t.args, t.at))
    return [...map.values()].sort((a, b) => a.path.localeCompare(b.path))
  }, [outputs, session])
  return (
    <div className="panel-body">
      {files.length === 0 && <div className="muted panel-empty">Noch keine Dateien. Hier steht, was Forge in diesem Chat liest oder ändert.</div>}
      {files.map((f) => (
        <button type="button" key={f.path} className="file-row" onClick={() => void openFile(f.path)} title="Datei ansehen">
          <Icon name={f.kind === 'geändert' ? 'pen' : 'file'} className="file-kind" label={f.kind} />
          <span className="mono file-path" data-file-path={f.path}>{f.path}</span>
        </button>
      ))}
    </div>
  )
}
