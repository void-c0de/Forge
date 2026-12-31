// Fenster „Kontext“ mit allen Einzelheiten (Rechtsklick auf „Kontext“ in der Statuszeile → „Einzelheiten …“): Belegung, letzte Runden, Engine-Werte,
// zusammenfassen, kuerzen, vorab einlesen. Die Zahlen im Alltag stehen in eingabe/Statuszeile.tsx.
import React, { useEffect, useState } from 'react'
import { useStore, statsOrDefault, openContextDialog, fmtK, compress, prewarmNow, anyRunActive, isWarm, tokenLimits } from '../state/store'
import { CACHE_TYP_GROB_SATZ, type ContextStats, type EngineReport } from '../../../core/types'
import { grundInWorten } from '../../../core/analyse'
import { getApi } from '../state/api'
import { avgHitPct, cacheLine, fmtNum, fmtSec, missHint, roundTime } from '../lib/cache'
import { windowSourceHint, windowSourceTag, windowText } from '../lib/ctxsource'
import { dauer } from '../lib/dauer'
import { openAnalyse } from '../state/zahlen'
import Dialog from './ui/Dialog'

/** Welle 13b: Stufe nach Token-Schwellen (gelb ab Warnung, rot ab Kompressionsgrenze). */
export function loadClass(tokens: number, lim: { warnAt: number; compressAt: number }): string {
  return tokens >= lim.compressAt ? 'red' : tokens >= lim.warnAt ? 'yellow' : 'blue'
}

/** Welle 13b: Hinweis zur Auslastung (null = alles gut). */
export function loadHint(tokens: number, lim: { warnAt: number; compressAt: number }): string | null {
  if (tokens >= lim.compressAt) return `Kontext voll: Vor der nächsten Antwort fasst Forge den Verlauf von selbst zusammen (Grenze ${fmtK(lim.compressAt)} Token, der Rest bleibt fürs Denken und Antworten).`
  if (tokens >= lim.warnAt) return `Kontext wird voll: Ab ${fmtK(lim.compressAt)} Token fasst Forge den Verlauf von selbst zusammen. Für ein neues Thema lieber einen neuen Chat beginnen.`
  return null
}

function Row({ k, v }: { k: string; v: string }): React.JSX.Element {
  return <div className="ctx-row"><span className="muted">{k}</span><span>{v}</span></div>
}

/** Was hinter dem Strich eines Grunds steht (z. B. „RAM-Cache 2 GB zu klein“): nur als Hilfetext, der Satz selbst steht in einfachen Worten da. */
const zusatz = (reason?: string): string | undefined => (reason && grundInWorten(reason) !== reason ? / – (.+)$/s.exec(reason)?.[1] : undefined)

/** Gelber Hinweis: die letzte Runde musste viel Kontext neu einlesen - warum, und was hilft. */
export function CacheMiss({ reason, tip }: { reason: string; tip?: string }): React.JSX.Element {
  return (
    <div className="cache-miss-note">
      <div title={zusatz(reason)}>Neu eingelesen: {grundInWorten(reason)}</div>
      {missHint(reason) && <div className="small">{missHint(reason)}</div>}
      {tip && <div className="small">Tipp: {tip}</div>}
    </div>
  )
}

/** Kontext-Dialog: Engine-Werte (nur gelesen). Welle 91: dazu die Genauigkeit des Server-Zwischenspeichers, mit Warnsatz nur bei q4. */
export function EngineZeilen({ engine }: { engine: EngineReport }): React.JSX.Element {
  return (
    <div className="ctx-engine muted small" title="Forge liest diese Werte nur (llama-swap /running, /props, apply-template) und ändert nie Server-Einstellungen.">
      <div>Engine: {engine.summary}</div>
      {engine.model && <div>{engine.model}</div>}
      <div>{engine.template}</div>
      {engine.ram && <div>{engine.ram}</div>}
      {engine.cacheTyp && <div>Genauigkeit des Server-Zwischenspeichers: {engine.cacheTyp}{engine.cacheTypGrob ? `. ${CACHE_TYP_GROB_SATZ}` : ''}</div>}
    </div>
  )
}

/** Kontext-Dialog: Cache-Quote der letzten Runden (neueste oben). */
export function CacheRounds({ st }: { st: ContextStats }): React.JSX.Element | null {
  const rounds = st.cacheHistory ?? []
  if (!rounds.length) {
    return <div className="muted small">Cache: noch keine Messwerte. Manche Modell-Server liefern keine.</div>
  }
  const avg = avgHitPct(rounds)
  return (
    <div className="cache-rounds">
      <div className="cache-rounds-head">
        <span>Die letzten {rounds.length} Runden</span>
        {avg !== null && <span className="muted">Ø {avg} % aus dem Cache</span>}
      </div>
      <table className="u-table compact">
        <thead><tr><th>Zeit</th><th>Cache</th><th title="So viele Token musste das Modell nicht neu lesen">aus Cache</th><th>neu eingelesen</th><th>Dauer</th><th>neu eingelesen wegen … / Wartezeit</th></tr></thead>
        <tbody>
          {[...rounds].reverse().map((r) => (
            <tr key={r.at} className={r.miss ? 'miss' : ''}>
              <td>{roundTime(r.at)}</td>
              <td>{r.cacheHitPct} %</td>
              <td>{fmtNum(r.cacheTokens)}</td>
              <td>{fmtNum(r.promptEvalTokens)}</td>
              <td>{r.promptEvalMs ? fmtSec(r.promptEvalMs) : '–'}</td>
              <td className="reason" title={zusatz(r.reason)}>{r.reason ? grundInWorten(r.reason) : ''}{r.phases?.length ? <div className="muted small" title="Wie lange jede Wartephase vor dem ersten Token dieser Runde gedauert hat">Wartezeit: {r.phases.map((p) => `${p.label} ${fmtSec(p.ms)}`).join(' · ')}</div> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ContextDialog(): React.JSX.Element | null {
  const open = useStore((s) => s.contextOpen)
  const session = useStore((s) => s.session)
  // Jeder laufende Auftrag sperrt (auch in einer anderen Unterhaltung): das Modell hat nur einen Arbeitsplatz.
  const running = useStore((s) => anyRunActive(s))
  const warmOff = useStore((s) => s.settings.agent.prewarm === false)
  const warm = useStore(isWarm)
  const warmTokens = useStore((s) => s.prewarmed?.promptTokens ?? 0)
  const warmNote = useStore((s) => s.prewarmNote) // Welle 18b: Fehler beim Vorwaermen - leise Notiz statt rotem Toast
  const [busy, setBusy] = useState<string | null>(null)
  // Welle 27 Punkte 17/18: Engine-Werte (nur lesend) und Template-Selbsttest - beim Oeffnen einmal holen
  const [engine, setEngine] = useState<EngineReport | null>(null)
  useEffect(() => {
    if (!open) return
    let alive = true
    const f = getApi().server.engineInfo
    if (f) void f().then((r) => { if (alive) setEngine(r) }).catch(() => { /* nur Anzeige */ })
    return () => { alive = false }
  }, [open])
  if (!open) return null
  const st = statsOrDefault(session?.stats ?? null)
  const win = st.contextWindow || 0
  const src = st.contextWindowSource
  const pct = win > 0 ? Math.min(100, Math.round((st.usedTokens / win) * 100)) : st.usedPct
  const lim = tokenLimits(st)
  const cls = loadClass(st.usedTokens, lim)
  const hint = loadHint(st.usedTokens, lim)
  const run = async (m: 'drop_tool_outputs' | 'summarize', label: string): Promise<void> => {
    setBusy(label)
    try { await compress(m) } finally { setBusy(null) }
  }
  const warmNow = async (): Promise<void> => {
    setBusy('warm')
    try { await prewarmNow() } finally { setBusy(null) }
  }
  return (
    <Dialog size="small" title="Kontext" onClose={() => openContextDialog(false)}>
        <div className="dialog-body">
          <div className={`ctx-big ${cls}`}>
            <div className="ctx-bignum">{fmtK(st.usedTokens)} <span className="muted">/ {win ? fmtK(win) : '?'}</span>{win > 0 && (src === 'estimated' || src === 'remembered') && <span className="ctx-est" title={windowSourceHint(src)}> {windowSourceTag(src)}</span>}</div>
            <span className="ctx-bar"><span className="ctx-fill" style={{ width: `${pct}%` }} /></span>
            <div className="muted">{pct} % belegt. Ab {fmtK(lim.compressAt)} fasst Forge den Verlauf von selbst zusammen.</div>
            {hint && <div className={`ctx-load-hint ${cls}`}>{hint}</div>}
          </div>
          <div className="grid2">
            <Row k="Kontextfenster" v={windowText(win, src, '')} />
            <Row k="Gelesen (letzte Antwort)" v={st.lastPromptTokens.toLocaleString('de-DE')} />
            <Row k="Geschrieben (letzte Antwort)" v={st.lastCompletionTokens.toLocaleString('de-DE')} />
            <Row k="davon Denken (geschätzt)" v={`~${(st.lastReasoningTokens ?? 0).toLocaleString('de-DE')}`} />
            <Row k="Tempo" v={st.tokensPerSecond ? `${Math.round(st.tokensPerSecond)} Tok/s` : '–'} />
            <Row k="Letzte Antwortzeit" v={st.lastResponseMs ? dauer(st.lastResponseMs) : '–'} />
            <Row k="Nachrichten" v={String(session?.messages.filter((m) => !m.hidden).length ?? 0)} />
            {cacheLine(st) && <Row k="Cache (letzte Runde)" v={cacheLine(st)!} />}
            <Row k="Vorab eingelesen" v={warm ? `ja${warmTokens ? ` (${fmtK(warmTokens)} Token)` : ''}` : running ? 'Auftrag läuft' : warmOff ? 'ausgeschaltet' : warmNote ? 'nein (Server-Fehler)' : 'nein'} />
          </div>
          {warmNote && !warm && (
            <div className="ctx-warm-note muted small" title="Der Modell-Server hat es abgelehnt. Das ist nicht schlimm: Die nächste Nachricht liest den Verlauf dann ganz normal ein, nur der erste Start dauert etwas länger.">
              Vorab einlesen ging nicht: {warmNote.text} – nicht schlimm, die nächste Nachricht liest den Verlauf dann normal ein.
            </div>
          )}
          {win > 0 && (src === 'estimated' || src === 'remembered') && <div className="ctx-est-note muted small">{windowSourceHint(src)}</div>}
          {st.lastCacheMissReason && <CacheMiss reason={st.lastCacheMissReason} tip={st.cacheTip} />}
          <CacheRounds st={st} />
          {engine && <EngineZeilen engine={engine} />}
          <div className="dialog-actions col">
            <button type="button" className="btn primary" disabled={!session || !!busy || running} onClick={() => void run('summarize', 'sum')}
              title={running ? 'Gesperrt, solange ein Auftrag läuft – das Modell hat nur einen Arbeitsplatz und der Lauf schreibt gerade in den Verlauf.' : 'Ältere Nachrichten vom Modell zusammenfassen lassen; danach wird der Verlauf neu vorab eingelesen.'}>
              {busy === 'sum' ? 'Fasst zusammen …' : 'Verlauf zusammenfassen'}
            </button>
            <button
              type="button" className="btn ctx-warm-btn" disabled={running || warmOff || !!busy} onClick={() => void warmNow()}
              title={running ? 'Gesperrt, solange ein Auftrag läuft – das Modell hat nur einen Arbeitsplatz.'
                : warmOff ? 'Ausgeschaltet – einschalten unter Einstellungen → Modell → „Beim Tippen vorbereiten“.'
                  : 'Systemprompt, Werkzeuge und Verlauf jetzt schon einlesen, damit deine nächste Nachricht sofort dran ist.'}
            >
              {busy === 'warm' ? 'Liest ein …' : 'Verlauf vorab einlesen'}
            </button>
            <button type="button" className="btn" disabled={!session || !!busy || running} onClick={() => void run('drop_tool_outputs', 'drop')}
              title={running ? 'Gesperrt, solange ein Auftrag läuft.' : 'Nimmt die ältesten Ausgaben von Werkzeugen heraus, sofort und ohne das Modell zu fragen.'}>
              {busy === 'drop' ? 'Entfernt …' : 'Alte Ausgaben entfernen'}
            </button>
          </div>
          <button type="button" className="link-btn" onClick={() => { openContextDialog(false); openAnalyse() }}>Ganze Analyse öffnen</button>
        </div>
    </Dialog>
  )
}
