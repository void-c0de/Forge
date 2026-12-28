// Welle 39 Punkt 6: Qualitaetsprofil je Chat bzw. Lauf (ohne Electron, testbar).
// Schnell = kein automatischer Pruefer (pruefer-flow autoTriggerDue), kein Kritiker bei sauberem gruenem Test (criticSkipGreen),
// Lernen nur nach rot -> gruen bzw. Korrektur (autoLearnStrict), keine automatische Websuche bei rotem verify (noErrorResearch).
// Welle 72: Der Standard (Einstellung 'gruendlich', im Chat nichts gewaehlt) folgt den Einstellungen - Kritiker nur bei Auffaelligkeiten,
// Lernen nur nach rot -> gruen. Ein ausdruecklich gewaehltes „Gründlich“ (Chat oder Lauf) laesst den Kritiker immer laufen und lernt
// auch aus Quellen und Waechter-Hinweisen.
import type { QualityProfile, RunOptions, Settings } from '../core/types'

/** Welle 39 Punkt 6: Profil des Laufs - Lauf-Option, sonst Chat, sonst Einstellung (Standard 'gruendlich'). */
export function profileFor(run: QualityProfile | undefined, chat: QualityProfile | undefined, settings: Pick<Settings, 'agent'>): QualityProfile {
  return run ?? chat ?? (settings.agent.profile === 'schnell' ? 'schnell' : 'gruendlich')
}

/** Welle 39 Punkt 6: Wirkung des Profils auf die Lauf-Optionen. explicit (Welle 72) = „Gründlich“ ausdruecklich gewaehlt. */
export function profileOptions(profile: QualityProfile, explicit = false): Partial<RunOptions> {
  if (profile === 'schnell') return { criticSkipGreen: true, autoLearnStrict: true, noErrorResearch: true }
  return explicit ? { criticSkipGreen: false, autoLearnStrict: false } : {}
}
