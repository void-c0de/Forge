// Gliederung und Woerter des Gedaechtnisses: dieselben wie am PC.
export { artVon } from '../../../src/renderer/src/components/gedaechtnis/art'
export { klasse } from '../../../src/core/memory/einordnung'
export { ohnePlatz } from '../../../src/core/memory/uebersicht'
export { FILTER, gliedern, istNeu, standZeilen, type Datei, type Filter, type Gliederung } from '../../../src/renderer/src/components/gedaechtnis/daten'

/** Wie viele Regeln stehen in einer FORGE.md? Jeder Punkt einer Liste zaehlt, ohne Liste jeder Absatz; Ueberschriften und Code nicht. */
export function regelZahl(text: string): number {
  const t = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, '').replace(/<!--[\s\S]*?-->/g, '')
  const punkte = t.match(/^\s*(?:[-*+]|\d+[.)])\s+\S/gm)?.length ?? 0
  return punkte || t.split(/\n\s*\n/).filter((a) => a.split('\n').some((l) => l.trim() && !/^\s*#/.test(l))).length
}
