// Welle 28: Seite „Was kann Forge?“ - alle Funktionen nach Bereichen, mit Suche, Tastenkuerzel (live aus der eigenen Belegung)
// und „Ausprobieren“ (fuehrt genau den passenden Eintrag der Befehls-Palette aus, keine eigene Logik). Daten: lib/features.ts.
// Geoeffnet ueber Strg+K → „Funktionen“, das Menue ⋯ und die Tastenkuerzel-Uebersicht.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useStore, openPalette, toast } from '../state/store'
import { FEATURES, FEATURE_AREAS, TRY_PALETTE, filterFeatures, groupFeatures, type Feature } from '../lib/features'
import { bindingsOf, isShortcutId, type Bindings } from '../lib/shortcuts'
import { registerPaletteItems, type PaletteItem } from '../lib/palette'
import { createFlag } from '../lib/flag'
import { Keys } from './ShortcutSettings'
import { currentPaletteItems } from './CommandPalette'
import Dialog from './ui/Dialog'
import { Icon } from './ui/Icon'

const flag = createFlag(false)
export const openFeatures = (open: boolean): void => flag.set(open)
export const featuresOpen = (): boolean => flag.get()

// Befehls-Palette (Strg+K): Eintrag „Funktionen“
registerPaletteItems(() => [{
  id: 'act:features', section: 'aktion', label: 'Funktionen – Was kann Forge?', detail: 'Alle Funktionen nach Bereichen, mit Tastenkürzel und „Ausprobieren“',
  keywords: 'funktionen features hilfe was kann forge uebersicht anleitung', run: () => openFeatures(true)
}])

/** Ausprobieren-Aktion ausfuehren: Palette selbst oder ein Palette-Eintrag. false = gerade nicht verfuegbar. */
export function runTry(id: string, items: PaletteItem[]): boolean {
  if (id === TRY_PALETTE) { openPalette(true); return true }
  const it = items.find((x) => x.id === id)
  if (!it) return false
  it.run()
  return true
}

/** Inhalt (ohne Store - testbar mit renderToStaticMarkup). available = IDs, die „Ausprobieren“ gerade ausfuehren kann. */
export function FeaturesBody({ query, bindings, available, onTry }: {
  query: string; bindings: Bindings; available: ReadonlySet<string>; onTry: (f: Feature) => void
}): React.JSX.Element {
  const groups = groupFeatures(filterFeatures(FEATURES, query))
  if (!groups.length) return <div className="feat-empty muted">Nichts gefunden – andere Wörter probieren (z. B. „Prüfer“, „Update“, „Plan“).</div>
  return (
    <>
      {groups.map((g) => (
        <section key={g.area.id} className="feat-sec" aria-label={g.area.title}>
          <h4>{g.area.title}<span className="muted small"> – {g.area.intro}</span></h4>
          <div className="feat-grid">
            {g.items.map((f) => {
              const combo = f.kuerzel && isShortcutId(f.kuerzel) ? bindings[f.kuerzel] : undefined
              const can = !!f.ausprobieren && (f.ausprobieren === TRY_PALETTE || available.has(f.ausprobieren))
              return (
                <article key={f.id} className="feat-card" data-feature={f.id}>
                  <div className="feat-head">
                    <span className="feat-name">{f.name}</span>
                    {f.nurApp && <span className="feat-tag" title="Gibt es nur in der Android-App">App</span>}
                  </div>
                  <p className="feat-text">{f.text}</p>
                  <div className="feat-foot">
                    {combo ? <Keys combo={combo} /> : null}
                    {f.tasten && <kbd className="feat-kbd">{f.tasten}</kbd>}
                    <span className="feat-spacer" />
                    {f.ausprobieren && (
                      <button type="button" className="btn small-btn feat-try" disabled={!can} onClick={() => onTry(f)}
                        title={can ? `Ausprobieren: ${f.name}` : 'Gerade nicht verfügbar – z. B. erst einen Chat öffnen'}>Ausprobieren</button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      ))}
    </>
  )
}

export default function FeaturesDialog(): React.JSX.Element | null {
  const open = flag.use()
  if (!open) return null
  return <FeaturesPanel />
}

function FeaturesPanel(): React.JSX.Element {
  const overrides = useStore((s) => s.settings.ui.shortcuts)
  // Neu berechnen, wenn sich Chat, Lauf oder Server aendern (z. B. „Prüfbefehl“ erst mit offenem Chat)
  const sig = useStore((s) => `${s.session?.id ?? ''}|${s.activeRunId ?? ''}|${s.serverStatus?.state ?? ''}|${s.keepAwake}|${s.settings.ui.compact}`)
  const [q, setQ] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const items = useMemo(() => currentPaletteItems(), [sig]) // eslint-disable-line react-hooks/exhaustive-deps
  const available = useMemo(() => new Set(items.map((i) => i.id)), [items])
  const bindings = useMemo(() => bindingsOf(overrides), [overrides])

  useEffect(() => {
    input.current?.focus()
  }, [])

  const tryIt = (f: Feature): void => {
    if (!f.ausprobieren) return
    openFeatures(false)
    try {
      if (!runTry(f.ausprobieren, currentPaletteItems())) toast('Gerade nicht verfügbar – z. B. erst einen Chat öffnen.', 'info')
    } catch (e) { toast(`Aktion fehlgeschlagen: ${(e as Error).message}`, 'error') }
  }

  return (
    <Dialog className="feat-dialog" title="Was kann Forge?" onClose={() => openFeatures(false)}
      note={`${FEATURES.length} Funktionen in ${FEATURE_AREAS.length} Bereichen. „Ausprobieren“ öffnet die passende Stelle.`}>
        <div className="feat-search">
          <Icon name="search" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} aria-label="Funktionen durchsuchen"
            placeholder="Funktion suchen, z. B. „Plan“, „Prüfer“, „Update“ …"
            title="Sucht in Name, Erklärung und Bereich (Umlaute und Groß/Klein egal). Esc schließt." />
        </div>
        <div className="feat-body" ref={body}>
          <FeaturesBody query={q} bindings={bindings} available={available} onTry={tryIt} />
        </div>
    </Dialog>
  )
}
