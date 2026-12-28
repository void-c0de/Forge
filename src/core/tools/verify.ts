import type { ToolDefinition } from '../types'
import { VERIFY_TARGET_GREEN, VERIFY_TARGET_RED, VERIFY_NEUTRAL, VERIFY_TIMEOUT, VERIFY_TARGET_TIMEOUT, HARNESS_NO_VERIFY_NOTE } from '../types'
import { suggestVerifyCommand } from '../verify/detect'
import { existsSync } from 'node:fs'
import { relative } from 'node:path'
import { runShell, formatCommandResult, commandOutput } from './run_command'
import { cleanOutput, UI_FULL_MAX_CHARS } from './output'
import { filterVerifyNoise } from './noise-filter'
import { syntaxCheck } from './syntax'
import { runPrueferRegression, PRUEFER_TIMEOUT_SEC } from '../verify/pruefer-run'
import { parseTestCount } from '../verify/testguard'
import { ROT_TROTZ_NULL, VERSCHLUCKT_HINWEIS, verschwiegeneRote } from '../verify/verschluckt'

/** Ausserhalb eines Laufs (Knopf "verify jetzt"): kein Pruefbefehl ist kein Fehler. */
export const NO_VERIFY_MSG = `${VERIFY_NEUTRAL} – kein Prüfbefehl erkannt. Festlegen unter Einstellungen → Verhalten → Prüfbefehl.`

/** Erkannter, aber nicht bestaetigter Befehl (build.bat, *.sln, g++ …) fuer den Hinweis bei NEUTRAL; leer = keiner. */
export function unconfirmedNote(cwd: string): string {
  const s = suggestVerifyCommand(cwd)
  if (!s || s.length > 300) return ''
  return `\nErkannt, nicht bestätigt: ${s} – als Nachweis verify target="${s.replace(/"/g, '\\"')}".`
}

/** Hinweis bei NEUTRAL ohne Steuerung durch den Lauf (verify jetzt, Tests): voller Hinweis + unbestaetigter Vorschlag. */
export function fullNoVerifyNote(cwd: string): string {
  return `${HARNESS_NO_VERIFY_NOTE}${unconfirmedNote(cwd)}`
}

/**
 * Kein Pruefbefehl: Syntax der geaenderten Dateien pruefen. ok = keine Syntaxfehler (fehlende Werkzeuge zaehlen nicht).
 * Welle 43: note = Hinweis an das Modell (der Lauf gibt ihn hoechstens einmal je Sitzung mit, '' = keiner); chosen = der Benutzer
 * arbeitet bewusst ohne Pruefbefehl (Kopfzeile sagt das, keine Anleitung).
 */
export async function neutralVerify(cwd: string, files: string[], signal?: AbortSignal, o: { note?: string; chosen?: boolean } = {}): Promise<{ ok: boolean; output: string }> {
  const errors: string[] = []
  let checked = 0
  for (const f of files) {
    if (!existsSync(f)) continue
    const r = await syntaxCheck(f, cwd, undefined, signal)
    if (r.skipped) continue
    checked++
    if (!r.ok) errors.push(`${relative(cwd, f).replace(/\\/g, '/')} (${r.tool}):\n${r.output.slice(0, 1500)}`)
  }
  const ok = errors.length === 0
  const head = `${VERIFY_NEUTRAL} – ${o.chosen ? 'ohne Prüfbefehl (so gewählt)' : 'kein Prüfbefehl'}; Syntax geprüft: ${ok ? 'ok' : 'Fehler'} (${checked} Datei${checked === 1 ? '' : 'en'})`
  const body = ok ? '' : `\n${errors.join('\n\n')}\nBehebe die Syntaxfehler mit edit_file.`
  const note = o.note === undefined ? fullNoVerifyNote(cwd) : o.note
  return { ok, output: `${head}${body}${note ? `\n${note}` : ''}` }
}

/** Welle 13c: Zeitlimit des Pruefbefehls in Sekunden (Einstellung verifyTimeoutSec, sonst Befehls-Timeout). */
export function verifyTimeoutOf(ctx: { verifyTimeoutSec?: number; commandTimeoutSec: number }): number {
  const v = ctx.verifyTimeoutSec
  return typeof v === 'number' && v > 0 ? v : ctx.commandTimeoutSec
}
/** Hinweis bei Zeitlimit: kein Rot - gezielter pruefen oder mit Vermerk abschliessen. */
export const TIMEOUT_NOTE = 'Der Prüfbefehl wurde wegen des Zeitlimits abgebrochen – das ist KEIN Fehler im Code. Prüfe gezielter (verify target="<einzelner Test>") oder schließe mit ## Fertig ab und nenne den Timeout. Das Zeitlimit lässt sich in den Einstellungen erhöhen (verify-Zeitlimit).'

/** Welle 12a: Ziel-Befehl eines verify-Aufrufs (leer = volles verify). */
export function verifyTarget(args: Record<string, unknown> | undefined): string {
  const t = args?.target
  return typeof t === 'string' ? t.trim() : ''
}

export const verifyTool: ToolDefinition = {
  name: 'verify',
  kind: 'exec',
  description:
    'Fuehrt den Pruefbefehl aus (VERIFY GRÜN/ROT). Mit target="<befehl>" einzelner Nachweis (VERIFY ZIEL GRÜN/ROT; ersetzt nicht volles verify).',
  parameters: {
    type: 'object',
    properties: {
      target: { type: 'string', description: 'Befehl, der genau den Fehler zeigt (vor dem Fix rot, danach grün)' }
    }
  },
  async run(args, ctx) {
    // Welle 13c: eigenes Zeitlimit fuer den Pruefbefehl (Standard 600 s); ueberschritten = eigener Status, kein Rot
    const limit = verifyTimeoutOf(ctx)
    const target = verifyTarget(args)
    if (target) {
      const r = await runShell(target, ctx.cwd, limit, ctx.signal, undefined, undefined, ctx.onOutput)
      if (r.timedOut) return { ok: false, output: `${VERIFY_TARGET_TIMEOUT} (nach ${limit} s): ${target}\n${formatCommandResult(r, limit, ctx)}\n${TIMEOUT_NOTE}` }
      const rote = r.code === 0 ? verschwiegeneRote(target, r.output) : 0
      const ok = r.code === 0 && !rote
      const head = ok ? VERIFY_TARGET_GREEN : `${VERIFY_TARGET_RED} (${rote ? ROT_TROTZ_NULL(rote) : `exit ${r.code}`})`
      const o = commandOutput(r, limit, ctx)
      return { ok, output: `${head}: ${target}\n${rote ? `${VERSCHLUCKT_HINWEIS}\n` : ''}${o.text}`, ...(o.full ? { full: `${head}: ${target}\n${o.full}` } : {}) }
    }
    // Welle 19 Punkt 4: gespeicherte Prueftests des unabhaengigen Pruefers laufen mit (Regressionsschutz). Rot heisst Rot.
    const regression = async (): Promise<{ ok: boolean; output: string } | null> => {
      if (ctx.prueferRegression === false) return null
      try {
        return await runPrueferRegression(ctx.cwd, { signal: ctx.signal, timeoutSec: Math.min(limit, PRUEFER_TIMEOUT_SEC) })
      } catch (e) {
        return { ok: true, output: `Prüfer-Tests nicht ausgeführt: ${(e as Error).message}` }
      }
    }
    if (!ctx.verifyCommand) {
      // Welle 43: Hinweis an das Modell hoechstens einmal je Sitzung (bzw. gar nicht bei „Ohne Prüfbefehl arbeiten“)
      const nv = ctx.noVerifyNote?.()
      const n = await neutralVerify(ctx.cwd, ctx.changedFiles?.() ?? [], ctx.signal, nv ? { note: nv.note, chosen: nv.chosen } : {})
      const p = n.ok ? await regression() : null
      if (!p) return n
      // Prueftests rot -> echtes Rot (nicht mehr neutral); gruen -> neutral bleibt, Ergebnis angehaengt
      return p.ok ? { ok: true, output: `${n.output}\n${p.output}` } : { ok: false, output: `VERIFY ROT (Prüfer-Tests)\n${p.output}\n${n.output}` }
    }
    const r = await runShell(ctx.verifyCommand, ctx.cwd, limit, ctx.signal, undefined, undefined, ctx.onOutput)
    if (r.timedOut) return { ok: false, output: `${VERIFY_TIMEOUT} (nach ${limit} s) – kein Rot, Ergebnis unbekannt\n${formatCommandResult(r, limit, ctx)}\n${TIMEOUT_NOTE}` }
    const rote = r.code === 0 ? verschwiegeneRote(ctx.verifyCommand, r.output) : 0
    const ok = r.code === 0 && !rote
    if (ok) {
      const p = await regression()
      if (p && !p.ok) return { ok: false, output: `VERIFY ROT (Prüfer-Tests)\n${p.output}\n--- Prüfbefehl grün ---\n${formatCommandResult(r, limit, ctx)}` }
      // Welle 35: Gruenes volles verify belegt im Modell-Kontext nur EINE kompakte Zeile (spart hunderte Zeilen Pass-Logs und
      // zoegert Kontext-Kompression hinaus); Terminal/Tool-Karte und Test-Waechter sehen ueber `full` weiter die ganze Ausgabe.
      if (ctx.compactVerify === false) return { ok: true, output: `VERIFY GRÜN\n${formatCommandResult(r, limit, ctx)}${p ? `\n${p.output}` : ''}` }
      const tc = parseTestCount(r.output)
      const tcPart = tc ? ` · ${tc.passed} passed${tc.skipped ? `, ${tc.skipped} skipped` : ''} (${tc.total})` : ''
      const pPart = p ? ` · ${p.output.split('\n')[0]}` : ''
      const line = `VERIFY GRÜN: exit 0 in ${r.durationMs}ms${tcPart}${pPart}`
      const clean = cleanOutput(r.output)
      const full = (`VERIFY GRÜN\nexit 0 in ${r.durationMs}ms` + (clean ? `\n${clean}` : '') + (p ? `\n${p.output}` : '')).slice(0, UI_FULL_MAX_CHARS)
      return { ok: true, output: line, full }
    }
    const head = rote ? `VERIFY ROT (${ROT_TROTZ_NULL(rote)})\n${VERSCHLUCKT_HINWEIS}` : `VERIFY ROT (exit ${r.code})`
    const o = commandOutput(r, limit, ctx)
    // Welle 61: Anti-Rausch-Filter bei langen roten Ausgaben (volle Ausgabe bleibt ueber `full` erhalten)
    const nf = ctx.compactVerify === false ? { text: o.text, filtered: false, droppedLines: 0 } : filterVerifyNoise(o.text)
    const fullText = o.full ?? (nf.filtered ? o.text : undefined)
    return { ok, output: head + '\n' + nf.text, ...(fullText ? { full: head + '\n' + fullText } : {}) }
  }
}
