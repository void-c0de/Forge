// Welle 46b: Qualitaetsprofil (Welle 39, „Schnell“/„Gründlich“) und Aufwand (Welle 40, Denkstufe) je Chat in der App - wie am PC
// (Profil-Schalter und Modell-Menue → „Aufwand“). Gespeichert wird am PC ueber session:set-meta (profile / effort), es gilt ab dem
// naechsten Auftrag. Die Aufloesung (Chat-Wahl > festgehaltene Stufe > Einstellung) kommt aus src/core/effort.ts (eine Quelle).
// Rein (ohne DOM/Netz), testbar.
import { effortCapsOf, effortChoiceOf, effortMenu, isEffortChoice, resolveEffort, vornGilt, type EffortOption } from '../../../src/core/effort'
import type { EffortChoice, ModelsInfo, QualityProfile, Session, TuneDefaults } from './types'

/** Welle 72: 'standard' = im Chat nichts gewaehlt, es gelten die Einstellungen am PC. */
export type ProfileChoice = QualityProfile | 'standard'
export const PROFILE_LABEL: Record<ProfileChoice, string> = { standard: 'Standard', schnell: 'Schnell', gruendlich: 'Gründlich' }
/** Dieselben Sätze wie im Modell-Menü am PC (eingabe/Menues.tsx PROFILE; mobile/test/w79-chat.test.tsx vergleicht sie). */
export const PROFILE_HELP: Record<ProfileChoice, string> = {
  standard: 'Prüft mit Tests, zweiter Blick nur bei Auffälligem',
  gruendlich: 'Sieht jede Änderung ein zweites Mal durch',
  schnell: 'Ohne zweite Prüfung, am schnellsten fertig'
}
/** Auswahl im Blatt „Qualität“ (ist am PC „Schnell“ voreingestellt, gibt es kein eigenes „Standard“). */
export function profileOptions(defaults: TuneDefaults | null): ProfileChoice[] {
  return defaults?.profile === 'schnell' ? ['schnell', 'gruendlich'] : ['standard', 'gruendlich', 'schnell']
}
export const EFFORT_REREAD = 'Wechsel mitten im Chat: der Verlauf wird einmal neu eingelesen.'

export interface ChatTune {
  profile: ProfileChoice
  /** Profil ausdruecklich fuer diesen Chat gewaehlt (sonst Einstellung am PC). */
  profileExplicit: boolean
  effort: EffortChoice
  effortExplicit: boolean
  options: EffortOption[]
  /** Geltende Stufe, woertlich wie das Modell sie nennt; '' = dieses Modell hat keine. */
  effortLabel: string
  /** Satz statt der Stufen (Modell ohne Stufen bzw. noch nicht gelesen), '' = keiner. */
  effortText: string
  /** Ein Aufwand-Wechsel liest den Verlauf neu ein (Template rendert die Stufe vorne, Chat hat schon Nachrichten). */
  reread: boolean
}

/** Profil und Aufwand des offenen Chats (wie chatEffortInfo/profileFor am PC). Ohne Einstellungen: Standard / medium. */
export function chatTune(session: Pick<Session, 'profile' | 'effort' | 'effortPick' | 'modellVorn' | 'messages'> | null, defaults: TuneDefaults | null, models: ModelsInfo | null, model = ''): ChatTune {
  const caps = effortCapsOf(models, model)
  const hasMessages = !!session?.messages.length
  const r = resolveEffort({ pick: session?.effortPick, pinned: session?.effort, hasMessages, locked: caps.early === true, setting: { reasoningEffort: defaults?.reasoningEffort, thinking: defaults?.thinking } })
  const id = model || models?.current || ''
  const da = models?.status === 'ok' ? models.models.find((m) => m.id === id)?.loaded : undefined
  const menu = effortMenu(caps.family, caps.angebot, effortChoiceOf(r), typeof da === 'boolean' ? da : undefined, vornGilt(session, id, caps.early), r.effort) // Welle 78: nur, was das Modell kennt
  return {
    profile: session?.profile ?? (defaults?.profile === 'schnell' ? 'schnell' : 'standard'),
    profileExplicit: !!session?.profile,
    effort: menu.value ?? effortChoiceOf(r),
    effortExplicit: !!session?.effortPick,
    options: menu.options,
    effortLabel: menu.label,
    effortText: menu.text,
    reread: hasMessages && caps.early === true
  }
}

/** Relevante Teile der (geschwaerzten) PC-Einstellungen aus settings:get bzw. settings:changed. null = unbrauchbar. */
export function tuneDefaultsOf(raw: unknown): TuneDefaults | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as { agent?: { profile?: unknown }; model?: { reasoningEffort?: unknown; thinking?: unknown } }
  const eff = o.model?.reasoningEffort
  const th = o.model?.thinking
  return {
    profile: o.agent?.profile === 'schnell' ? 'schnell' : 'gruendlich',
    ...(isEffortChoice(eff) && eff !== 'off' ? { reasoningEffort: eff } : {}),
    ...(th === 'auto' || th === 'adaptive' || th === 'off' ? { thinking: th } : {})
  }
}
