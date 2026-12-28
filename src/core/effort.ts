// Welle 40: Aufwand (Denkstufe) je Chat bzw. Lauf - Auswahl im Modell-Menue der Titelleiste (ohne Electron, testbar).
// Vorrang: Lauf > Chat (ausdrueckliche Wahl im Menue, Session.effortPick) > festgehaltene Stufe des Chats (Session.effort, nur wenn
// das Template die Stufe vorne im Prompt rendert, Welle 27 Punkt 18) > Einstellung (model.reasoningEffort / model.thinking).
// Die Wahl fuer den CHAT ueberstimmt die Festlegung - dann wird der Verlauf einmal neu eingelesen (das Menue sagt es vorher). Welle 72:
// die Wahl nur fuer EINEN Auftrag aendert den Prompt-Anfang nie (sonst zweimal alles neu einlesen: hin und zurueck) - steht die Stufe
// vorne im Prompt, bleibt sie stehen und der Aufwand wirkt ueber das Denk-Budget (once); festgehalten wird sie auch nicht.
// Welle 81: Forge benennt nichts um - jede Stufe steht ueberall woertlich so da, wie sie ans Modell geht ("max", "low", "xhigh").
import type { EffortCaps, EffortChoice, ReasoningEffort, Session } from './types'
import { isQwen, modelFamily, STUFEN_WORT, type ModelFamily, type ModelFamilySetting } from './llm/model-caps'
import type { AufwandAngebot, ModellVorn } from './llm/modell-profil'

export function isEffortChoice(x: unknown): x is EffortChoice {
  return typeof x === 'string' && STUFEN_WORT.test(x)
}

type Thinking = 'auto' | 'adaptive' | 'off'

export interface EffortInput {
  /** Aufwand nur fuer diesen Lauf (RUN_START effort). */
  run?: EffortChoice
  /** Ausdrueckliche Wahl im Menue fuer diesen Chat (Session.effortPick). */
  pick?: EffortChoice
  /** Festgehaltene Stufe des Chats (Session.effort). */
  pinned?: ReasoningEffort
  /** Chat hat schon Nachrichten. */
  hasMessages: boolean
  /** Template rendert die Stufe vorne im Prompt (Template-Selbsttest effortEarly === true). */
  locked: boolean
  /** Welle 72: Auftrags-Wahl (run) darf die gesendete Stufe nicht aendern - auch bei unbekannter Vorlage auf der sicheren Seite.
   *  Fehlt = locked. */
  runLocked?: boolean
  /** Einstellungen (Modell → Denk-Aufwand, Nachdenken). */
  setting: { reasoningEffort?: ReasoningEffort; thinking?: Thinking }
}

export interface EffortResolved {
  /** Benutzer-Stufe dieses Laufs (vor der Abbildung je Modellfamilie, model-caps.ts wireEffort). */
  effort: ReasoningEffort
  /** Nachdenken fuer diesen Lauf ('off' = kein Nachdenken). */
  thinking: Thinking
  source: 'run' | 'chat' | 'pin' | 'setting'
  /** Die festgehaltene Stufe weicht von der Einstellung ab (Hinweis im Chat). */
  pinNote: boolean
  /** Welle 72: Aufwand nur fuer diesen Auftrag, wirkt ueber das Denk-Budget (ModelConfig.effortOnce) - effort bleibt die Chat-Stufe. */
  once?: EffortChoice
}

export function resolveEffort(i: EffortInput): EffortResolved {
  const setEffort = i.setting.reasoningEffort ?? 'medium'
  const setThinking: Thinking = i.setting.thinking ?? 'adaptive'
  const pinActive = i.locked && i.hasMessages && !!i.pinned
  // Stufe, die den Prompt-Anfang bestimmt, wenn nichts ausdruecklich gewaehlt ist (bei "Aus" bleibt sie - KV-Cache)
  const base: ReasoningEffort = pinActive ? i.pinned! : setEffort
  const explicit = i.run ?? i.pick
  const source = i.run ? 'run' : 'chat'
  if (i.run && (i.runLocked ?? i.locked)) {
    // Stufe des Chats behalten (ausdrueckliche Chat-Wahl vor der festgehaltenen), Auftrags-Wahl nur zur Laufzeit
    const chat: ReasoningEffort = i.pick && i.pick !== 'off' ? i.pick : base
    const thinking: Thinking = i.run === 'off' ? 'off' : i.run === 'high' || i.run === 'xhigh' || i.run === 'max' ? 'auto' : setThinking === 'off' ? 'adaptive' : setThinking
    return { effort: chat, thinking, source: 'run', pinNote: false, once: i.run }
  }
  if (explicit === 'off') return { effort: base, thinking: 'off', source, pinNote: false }
  if (explicit) return { effort: explicit, thinking: setThinking === 'off' ? 'adaptive' : setThinking, source, pinNote: false }
  const pinNote = pinActive && i.pinned !== setEffort
  return { effort: base, thinking: setThinking, source: pinNote ? 'pin' : 'setting', pinNote }
}

/** Anzeige-Wert (Chip, Haken im Menue): 'off' bei Nachdenken aus, sonst die Stufe. */
export function effortChoiceOf(r: Pick<EffortResolved, 'effort' | 'thinking'>): EffortChoice {
  return r.thinking === 'off' ? 'off' : r.effort
}

/** Welle 81: Merker, ob die Wahl im Menue schon im Prompt steht (Session.modellVorn). */
type MitVorn = Pick<Session, 'effortPick' | 'modellVorn'>
/** Wahl im Modell-Menue eintragen: erst sie darf aendern, was in diesem Chat vorne im Prompt steht. */
export function mitStufenWahl<S extends MitVorn>(s: S, wahl: EffortChoice): S {
  return { ...s, effortPick: wahl, ...(s.modellVorn ? { modellVorn: { ...s.modellVorn, wahl: 'offen' as const } } : {}) }
}
/** Was in diesem Chat vorne im Prompt steht und deshalb weiter gilt, egal was Einstellung oder Liste inzwischen sagen. undefined = es gilt die Wahl
 *  bzw. die Einstellung. early = false: die Stufe steht nur am Ende und darf jederzeit wechseln. */
export function vornGilt(s: (MitVorn & { messages: readonly { role: string }[] }) | null | undefined, model: string, early: boolean | null): NonNullable<Session['modellVorn']> | undefined {
  const v = s?.modellVorn
  if (!s || !v || early === false || v.modell !== model || v.wahl === 'offen' || (s.effortPick && v.wahl !== 'fest')) return undefined
  return s.messages.some((m) => m.role === 'assistant') ? v : undefined
}

export interface EffortOption {
  value: EffortChoice
  /** Das Wort, das ans Modell geht (bzw. An, Aus, Vorgabe, wo es keins gibt). */
  label: string
  /** Kurze Erklaerung daneben. */
  note?: string
  recommended?: boolean
}
/** Kurze Erklaerung zu bekannten Woertern; andere stehen ohne da. */
const ERKLAERUNG: Record<string, string> = {
  off: 'Antwortet sofort, ohne nachzudenken', minimal: 'Denkt kaum nach', low: 'Denkt nur kurz nach', medium: 'Guter Mittelweg', high: 'Für schwierige Aufgaben', xhigh: 'Sehr gründlich, dauert länger', max: 'Am gründlichsten, dauert am längsten'
}
const eigen = <T>(r: Record<string, T> | undefined, k: string): T | undefined => (r && Object.prototype.hasOwnProperty.call(r, k) ? r[k] : undefined)

/** Angebot der Qwen-Familien, solange (oder falls) weder Liste noch Modell-Profil gelesen ist: Qwen 3 kennt kein high, Qwen 4 kein medium. */
const FAMILIE: Record<ModelFamily, AufwandAngebot> = {
  default: { wahl: ['off', 'low', 'medium', 'xhigh'], zeigt: { minimal: 'low', high: 'xhigh', max: 'xhigh' }, namen: { off: 'Aus' } },
  qwen4: { wahl: ['off', 'low', 'high', 'xhigh'], zeigt: { minimal: 'low', medium: 'high', max: 'xhigh' }, namen: { off: 'off' } }
}
export const KEINE_STUFEN = 'Dieses Modell kennt keine Denkstufen. Wie lange es nachdenkt, entscheidet es selbst.'
export const STUFEN_UNBEKANNT = 'Forge kennt die Denkstufen dieses Modells noch nicht. Nennt der Server sie, stehen sie nach dem ersten Auftrag hier.'
/** Welle 79: das Modell ist gerade nicht geladen - Forge laedt es nicht nur zum Nachsehen. */
export const STUFEN_SCHLAEFT = 'Dieses Modell ist gerade nicht geladen. Seine Denkstufen stehen hier, sobald es zum ersten Mal geantwortet hat.'
/** Welle 79: geladen und trotzdem nichts zu lesen (keine oder eine unlesbare Chat-Vorlage). */
export const STUFEN_NICHT_GENANNT = 'Der Modell-Server nennt für dieses Modell keine Denkstufen. Wie lange es nachdenkt, entscheidet es selbst.'

/** Welle 81: die Vorlage nimmt jede Stufe, nennt aber keine. */
export const STUFEN_OFFEN = 'Mehr Denkstufen nennt dieses Modell nicht. Stehen sie in der Modell-Liste (llama-swap, „denkstufen“), erscheinen sie hier.'

export interface EffortMenu {
  options: EffortOption[]
  /** Der Punkt, der gerade gilt (undefined = nichts zu waehlen). */
  value?: EffortChoice
  /** Name dafuer am Knopf, '' = nichts anzeigen. */
  label: string
  /** Satz statt bzw. unter den Punkten ('' = keiner). */
  text: string
}

/** Welle 78: Angaben zum Modell des offenen Chats. Nennt der Hauptprozess dieses Modell nicht, entscheidet der Name (Qwen wie bisher, sonst
 *  „noch nicht gelesen“). */
export function effortCapsOf(info: { current: string; effortCaps?: EffortCaps; effortCapsJe?: Record<string, EffortCaps> } | null | undefined, model: string, setting: ModelFamilySetting = 'auto'): EffortCaps {
  const da = info?.effortCapsJe?.[model] ?? (!model || model === info?.current || !info?.effortCapsJe ? info?.effortCaps : undefined)
  return da ?? { family: modelFamily(model, undefined, setting), early: null, ...(!model || isQwen(model) || setting !== 'auto' ? {} : { angebot: null }) }
}

/** Welle 78: Aufwand-Menue fuer PC und App - nur, was das Modell wirklich kennt. angebot: undefined = Qwen ohne gelesenes Profil bzw. alter
 *  Hauptprozess, null = Modell noch nicht gelesen. geladen: laut Modell-Liste (undefined = nicht bekannt). vorn: was im offenen Chat vorne im
 *  Prompt steht (vornGilt) - dann gilt das, nicht die Einstellung. stufe: die Stufe hinter „Aus“ (EffortResolved.effort) - sie gilt, wenn das Modell
 *  sich nicht abschalten laesst. */
export function effortMenu(family: ModelFamily, angebot: AufwandAngebot | null | undefined, current: EffortChoice, geladen?: boolean, vorn?: ModellVorn, stufe: ReasoningEffort = 'medium'): EffortMenu {
  if (angebot === null) return { options: [], label: '', text: geladen === undefined ? STUFEN_UNBEKANNT : geladen ? STUFEN_NICHT_GENANNT : STUFEN_SCHLAEFT }
  const a = angebot ?? FAMILIE[family]
  // „medium“ ohne eigenen Sinn: nur An und Aus bzw. die Vorgabe des Modells (ein aelterer PC schickt keine Namen mit)
  const platz = a.namen ? eigen(a.namen, 'medium') !== undefined : a.wahl.length === 2 && a.wahl[0] === 'off' && a.wahl[1] === 'medium'
  const nurSchalter = platz && a.wahl.length === 2
  const name = (v: EffortChoice): string => eigen(a.namen, v) ?? (v === 'off' ? 'Aus' : v === 'medium' && platz ? 'An' : v)
  const mitte = a.wahl.includes('medium') ? 'medium' : eigen(a.zeigt, 'medium') // die Vorgabe des Modells
  const zeigt = (e: string): EffortChoice | undefined => (a.wahl.includes(e) ? e : eigen(a.zeigt, e) ?? (e === 'off' ? undefined : eigen(a.zeigt, '?') ?? mitte))
  const empfohlen = nurSchalter || mitte === 'off' ? undefined : mitte
  const options = a.wahl.map((value): EffortOption => {
    const label = name(value)
    const note = eigen(ERKLAERUNG, value === 'medium' ? label : value) ?? (value === 'medium' ? 'Denkt nach, so lange es das für nötig hält' : undefined)
    return { value, label, ...(note ? { note } : {}), ...(value === empfohlen ? { recommended: true } : {}) }
  })
  // „Aus“ gespeichert, das Modell denkt aber immer: es gilt die Stufe dahinter
  let value = zeigt(current) ?? zeigt(stufe)
  let gilt: string | undefined
  if (vorn && !(current === 'off' && a.ausHinten)) {
    const s = vorn.aus ? 'off' : vorn.stufe
    value = !s || a.wahl.includes(s) || eigen(a.zeigt, s) === 'off' ? zeigt(s) : undefined
    if (!value && s) gilt = name(s) // steht nicht (mehr) in der Liste, gilt in diesem Chat aber weiter
  }
  if (value && !a.wahl.includes(value)) { gilt = name(value); value = undefined } // geht so hinaus, die Liste nennt es aber nicht
  const text = a.offen ? STUFEN_OFFEN : options.length && !nurSchalter ? '' : KEINE_STUFEN
  return { options, ...(value ? { value } : {}), label: gilt ?? options.find((o) => o.value === value)?.label ?? '', text }
}
