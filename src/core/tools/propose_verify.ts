// Welle 43/74: Tool propose_verify - das Modell nennt einen Pruefbefehl, wenn Forge selbst keinen erkennt. Forge fragt niemanden: Lief genau
// dieser Befehl in diesem Projekt schon einmal durch, gilt er ab dem naechsten verify, sonst verfaellt der Vorschlag (core/verify/gemerkt.ts).
import type { ToolDefinition } from '../types'
import { PROPOSE_VERIFY_TOOL } from '../types'

export const proposeVerifyTool: ToolDefinition = {
  name: PROPOSE_VERIFY_TOOL,
  kind: 'read',
  noAsk: true,
  description: 'Kein Prüfbefehl? Nennt Forge den richtigen, nachdem er einmal durchlief; dann nutzt ihn verify.',
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'z. B. "build.bat"' },
      reason: { type: 'string', description: 'Warum (ein Satz)' }
    },
    required: ['command']
  },
  async run(args, ctx) {
    const command = typeof args.command === 'string' ? args.command.trim() : ''
    const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 300) : ''
    if (!command) return { ok: false, output: `${PROPOSE_VERIFY_TOOL}: "command" fehlt (der vorgeschlagene Befehl als Text).` }
    if (command.length > 500 || /[\r\n]/.test(command)) return { ok: false, output: `${PROPOSE_VERIFY_TOOL}: der Befehl muss eine Zeile sein (höchstens 500 Zeichen; mehrere Schritte mit && verbinden).` }
    if (!ctx.proposeVerify) return { ok: true, output: `${PROPOSE_VERIFY_TOOL}: hier nicht möglich. Nachweis stattdessen: verify target="${command.replace(/"/g, '\\"')}".` }
    const r = ctx.proposeVerify({ command, reason })
    return { ok: true, output: proposalOutput(r, command), extra: { pruefbefehl: { befehl: command, gemerkt: r === 'gemerkt' } } }
  }
}

/** Antwort an das Modell auf einen Vorschlag (Tool propose_verify bzw. umgeleitete forge.json). */
export function proposalOutput(r: 'gemerkt' | 'verfallen' | 'none' | 'exists', command: string): string {
  const target = `verify target="${command.replace(/"/g, '\\"')}"`
  if (r === 'exists') return `${PROPOSE_VERIFY_TOOL}: es gibt schon einen Prüfbefehl – rufe verify (ohne target) auf.`
  if (r === 'none') return `${PROPOSE_VERIFY_TOOL}: der Benutzer arbeitet in diesem Projekt bewusst ohne Prüfbefehl. Kein Vorschlag nötig – verify (Syntax) bzw. ${target} genügen.`
  if (r === 'gemerkt') return `Gemerkt: „${command}“ prüft ab jetzt dieses Projekt – rufe verify (ohne target) auf.`
  return `Nicht übernommen: „${command}“ ist in diesem Projekt noch nicht durchgelaufen (oder ist kein Build-/Testbefehl). Nachweis: ${target}. Läuft er durch, nenne ihn noch einmal mit ${PROPOSE_VERIFY_TOOL}.`
}
