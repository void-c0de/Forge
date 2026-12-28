// Welle 10: Uebersicht aller Stichwoerter, die der Harness in der Nachricht erkennt (/stichwoerter, Drei-Punkte-Menue).
import React from 'react'
import { useStore, openKeywordHelp, openSettings } from '../state/store'
import { RULES, RULE_GROUPS, type KeywordRule } from '../../../core/prompts/directive-patterns'
import type { CustomKeywordRule } from '../../../core/types'
import Dialog from './ui/Dialog'

// Feste Zeilen (Dateien, Quellen, Befehle); die Stichwort-Regeln kommen aus der Regeltabelle RULES (eine Quelle der Wahrheit).
const FILES_GROUP: { title: string; rows: [string, string][] } = { title: 'Dateien und Quellen', rows: [
  ['src/main.cpp, `util.h`', 'Datei im Projekt wird gesucht und als Anhang mitgegeben (bis 150 Zeilen ganz, sonst Umriss). Nicht gefundene werden gemeldet.'],
  ['@datei', 'Vorschlagsliste aus dem Projekt, Datei wird angehängt.'],
  ['#Name, Wissen: Name, aus der Quelle Name', 'Wissensquelle (Gedächtnis → Quellen) gezielt durchsuchen, Treffer als Anhang.'],
  ['github:owner/repo, GitHub-URL', 'README und Dateibaum des Repos als Anhang. Werkzeuge: github_search, github_read, github_fetch_repo.']
] }
const COMMANDS_GROUP: { title: string; rows: [string, string][] } = { title: 'Befehle (/ am Anfang)', rows: [
  ['/neu, /plan, /prüfen, /komprimieren, /modell, /skill, /export, /denken, /lernen <datei>, /stichwörter, /init', 'Schnellbefehle; „/“ tippen zeigt das Menü. /init schlägt eine FORGE.md für das Projekt vor (du gibst sie frei).']
] }
const EFFECT_TEXT: Record<string, string> = { readOnly: 'nur lesen', noVerify: 'ohne Prüfung', noTools: 'ohne Werkzeuge', thinkHard: 'gründlich denken' }

/** Gruppen der Hilfe: feste Zeilen + eingebaute Regeln (je Gruppe) + eigene Stichwoerter. Exportiert fuer Tests. */
export function keywordHelpGroups(custom: readonly CustomKeywordRule[] = []): { title: string; rows: [string, string][] }[] {
  const merged = new Map<string, KeywordRule[]>()
  for (const r of RULES) merged.set(r.group, [...(merged.get(r.group) ?? []), r])
  const groups = RULE_GROUPS.filter((g) => merged.has(g.id)).map((g) => {
    // gleiche Chips (z. B. fix + broken) zu einer Zeile zusammenfassen
    const byLabel = new Map<string, { examples: string[]; help: string }>()
    for (const r of merged.get(g.id)!) {
      const e = byLabel.get(r.label)
      if (e) e.examples.push(...r.examples)
      else byLabel.set(r.label, { examples: [...r.examples], help: r.help })
    }
    return { title: g.title, rows: [...byLabel.entries()].map(([label, v]) => [v.examples.slice(0, 5).join(', '), `${label}: ${v.help}`] as [string, string]) }
  })
  const own = custom.filter((r) => r.pattern?.trim())
  const ownGroup = own.length ? [{ title: 'Eigene Stichwörter (Einstellungen → Verhalten → Stichwörter)', rows: own.map((r) => [`${r.pattern}${r.regex ? ' (Regex)' : ''}`, `${r.enabled === false ? '(aus) ' : ''}${r.note || '–'}${r.effect && r.effect !== 'none' ? ` · Wirkung: ${EFFECT_TEXT[r.effect] ?? r.effect}` : ''}`] as [string, string]) }] : []
  return [FILES_GROUP, ...groups, ...ownGroup, COMMANDS_GROUP]
}

export default function KeywordHelp(): React.JSX.Element | null {
  const open = useStore((s) => s.keywordHelpOpen)
  const custom = useStore((s) => s.settings.agent?.keywordRules)
  if (!open) return null
  return (
    <Dialog className="kw-help" title="Stichwörter" onClose={() => openKeywordHelp(false)}
      note={<>Forge erkennt sie in deiner Nachricht und gibt dem Modell einen kurzen Hinweis. Groß und klein, ae statt ä und kleine Tippfehler sind egal. <button type="button" className="link-btn" onClick={() => { openKeywordHelp(false); openSettings(true, 'stichwoerter') }}>Eigene Stichwörter</button>.</>}>
        <div className="kw-help-body">
          {keywordHelpGroups(custom ?? []).map((g) => (
            <section key={g.title}>
              <h4>{g.title}</h4>
              <table>
                <tbody>
                  {g.rows.map(([k, v]) => <tr key={k}><td className="kw-help-key"><code>{k}</code></td><td className="muted">{v}</td></tr>)}
                </tbody>
              </table>
            </section>
          ))}
        </div>
    </Dialog>
  )
}
