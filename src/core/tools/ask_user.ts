// Welle 21: Tool ask_user - Rueckfrage an den Benutzer mit Antwort-Auswahl (wie Claude Desktop). Der Lauf wartet ohne Zeitlimit
// auf die Antwort (Karte am PC, Sheet in der App, Stopp moeglich); die Antwort kommt als Tool-Ergebnis zurueck.
// Aendert nichts -> kind 'read' (keine Berechtigungsfrage, im Plan-Modus erlaubt). Logik: core/ask.ts.
import type { AskAnswer, RunEvent, RunOptions, ToolContext, ToolDefinition } from '../types'
import { ASK_ABORTED, ASK_UNAVAILABLE, ASK_USER_TOOL, formatAskAnswer, parseAskQuestions } from '../ask'

export const askUserTool: ToolDefinition = {
  name: ASK_USER_TOOL,
  kind: 'read',
  noAsk: true,
  description:
    'Fragt den Benutzer bei echter Mehrdeutigkeit (1–4 Fragen, je 2–4 Optionen; „Sonstiges“ ergänzt Forge). Nicht für Bestätigungen.',
  parameters: {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            header: { type: 'string', description: '1–3 Wörter' },
            question: { type: 'string' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  description: { type: 'string' }
                },
                required: ['label']
              }
            },
            multiSelect: { type: 'boolean' },
            recommended: { type: 'string' }
          },
          required: ['header', 'question', 'options']
        }
      }
    },
    required: ['questions']
  },
  async run(args, ctx) {
    const questions = parseAskQuestions(args)
    if (typeof questions === 'string') return { ok: false, output: `${ASK_USER_TOOL}: ${questions}` }
    if (!ctx.askUser) return { ok: false, output: `${ASK_USER_TOOL}: ${ASK_UNAVAILABLE}` }
    if (ctx.signal.aborted) return { ok: false, output: ASK_ABORTED }
    // Stopp waehrend der Frage: auch ohne Antwort des Hosts sofort weiter (der Agent bricht dann ab)
    let onAbort: (() => void) | null = null
    const aborted = new Promise<null>((resolve) => {
      onAbort = () => resolve(null)
      ctx.signal.addEventListener('abort', onAbort, { once: true })
    })
    let answers: AskAnswer[] | null
    try {
      answers = await Promise.race([ctx.askUser(questions), aborted])
    } finally {
      if (onAbort) ctx.signal.removeEventListener('abort', onAbort)
    }
    if (!answers) return { ok: false, output: ASK_ABORTED }
    return { ok: true, output: formatAskAnswer(questions, answers) }
  }
}

let askSeq = 0
/** Rueckfrage-Kanal fuer ToolContext.askUser: meldet das Ereignis 'ask_user' und wartet auf den Host (RunOptions.askUser).
 *  Kein Host = undefined (das Tool meldet "hier nicht moeglich"). askId ist ueber Etappen hinweg eindeutig. */
export function askUserBridge(runId: string, emit: (e: RunEvent) => void, host: RunOptions['askUser']): ToolContext['askUser'] {
  if (!host) return undefined
  return async (questions) => {
    const askId = `ask-${Date.now().toString(36)}-${++askSeq}`
    emit({ type: 'ask_user', runId, askId, questions })
    return host({ askId, questions })
  }
}
