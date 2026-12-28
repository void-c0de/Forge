// Welle 78: Modell-Profile im Hauptprozess - einmal je Vorlage lesen (eigener Thread), in engine-info.json merken und beim Start wieder
// bereitstellen, damit schon die erste Anfrage nach einem Neustart zum Modell passt. Wirft nie.
import type { Session, Settings } from '../core/types'
import { denkbildOf, modellProfilOf, setModellProfil, type EngineInfo } from '../core/llm/engine'
import { istQwen } from '../core/llm/openai-client'
import { vornGilt } from '../core/effort'
import { kenntStufe, kurzzeichen, modellVorn, PROFIL_FASSUNG, type Denkbild, type ModellProfil, type ModellVorn } from '../core/llm/modell-profil'
import { profilAusVorlage } from '../core/llm/vorlage'
import { rememberedProfil, rememberProfil } from './engine-info'

type Modell = Settings['model']
const offen = new Map<string, Promise<void>>()
/** Vorlagen, die sich nicht lesen liessen: in dieser Sitzung nicht noch einmal versuchen. */
const unlesbar = new Set<string>()

/** Profil dieses Modells; beim ersten Mal aus dem Datenordner. undefined = noch unbekannt. */
export function profilFuer(dir: string, model: Modell): ModellProfil | undefined {
  const da = modellProfilOf(model)
  if (da) return da
  const p = rememberedProfil(dir, model.model)
  if (p) setModellProfil(model, p)
  return p
}

/** Nach dem Lesen der Engine-Werte: neue oder geaenderte Vorlage auswerten (im Hintergrund, abwartbar mit profilBereit). */
export function lerneProfil(dir: string, model: Modell, info: EngineInfo | null): void {
  const vorlage = info?.vorlage
  const alt = profilFuer(dir, model)
  if (!vorlage) return
  const zeichen = kurzzeichen(vorlage)
  const llama = info.llama === true && !info.strata
  const { baseUrl, model: id } = model
  const merke = (p: ModellProfil | null): void => {
    const neu = p && { ...p, arch: info.arch ?? p.arch, llama: llama || undefined, strata: info.strata || undefined }
    setModellProfil({ baseUrl, model: id }, neu)
    rememberProfil(dir, id, neu)
  }
  // Dieselbe Vorlage: nichts neu rendern, hoechstens Architektur und Engine nachtragen
  const gleich = alt?.vorlage === zeichen ? alt : undefined
  if (gleich?.v === PROFIL_FASSUNG) { if ((info.arch && gleich.arch !== info.arch) || (gleich.llama === true) !== llama || (gleich.strata === true) !== (info.strata === true)) merke(gleich); return }
  const key = `${baseUrl}|${id}|${zeichen}`
  if (offen.has(key) || unlesbar.has(key)) return
  const lauf = profilAusVorlage(vorlage).then((p) => {
    if (!p) unlesbar.add(key)
    // Welle 81: Stufen, die Forge zu genau dieser Vorlage schon einmal wusste, bleiben (laufende Chats) - auch wenn sie selbst keine nennt
    merke(p && gleich?.stufen.length && !p.stufen.length ? { ...p, stufen: gleich.stufen, ...(gleich.vorgabe ? { vorgabe: gleich.vorgabe } : {}) } : p ?? gleich ?? null)
  }).catch(() => undefined).finally(() => offen.delete(key))
  offen.set(key, lauf)
}

/** Laeuft das Auswerten gerade? Dauert wenige Hundertstel, die Frist faengt nur kaputte Vorlagen ab. */
export function profilBereit(model: Modell): Promise<unknown> | undefined {
  const vor = `${model.baseUrl}|${model.model}|`
  const l = [...offen].filter(([k]) => k.startsWith(vor)).map(([, p]) => p)
  return l.length ? Promise.all(l) : undefined
}

/**
 * Was in diesem Chat vorne im Prompt steht (Modelle ausser Qwen): dasselbe wie beim letzten Auftrag, damit nichts neu eingelesen wird - ausser
 * der Benutzer hat im Modell-Menue ausdruecklich etwas anderes gewaehlt. Setzt model.vorn; Rueckgabe = neuer Merker fuer die Sitzung.
 */
export function vornFestlegen(s: Pick<Session, 'messages' | 'effortPick' | 'modellVorn'> | null, model: Modell): Session['modellVorn'] | undefined {
  delete model.vorn
  if (istQwen(model)) return undefined
  const p = modellProfilOf(model), d = denkbildOf(model)
  const wahl = s?.effortPick
  const nach = (b: Denkbild | undefined): ModellVorn => {
    const v = modellVorn(b, model.reasoningEffort ?? 'medium', model.thinking === 'off' && model.effortOnce !== 'off')
    return b && wahl && wahl !== 'off' && !v.stufe && !v.aus && b.schalter.includes('') ? { ...v, an: true } : v
  }
  const soll = nach(d)
  const war = s?.modellVorn?.modell === model.model && s.messages.some((m) => m.role === 'assistant') ? s.modellVorn : undefined
  const egal = !!p && !p.stufeVorne && !soll.aus && !war?.aus && kenntStufe(p, soll.stufe) && kenntStufe(p, war?.stufe ?? '') // steht nur am Ende: darf jederzeit wechseln
  const bleibt = !!war && !egal && (!d || !!vornGilt(s, model.model, null) || (war.wahl === undefined && wieFrueher(war, p && nach(p))))
  model.vorn = bleibt ? { stufe: war.stufe, ...(war.aus ? { aus: true } : {}), ...(war.an ? { an: true } : {}) } : soll
  // Ueber das Modell ist noch nichts bekannt: die Wahl steht noch aus und gilt, sobald es bekannt ist
  const neu = { modell: model.model, ...model.vorn, ...(wahl ? { wahl: d ? 'fest' as const : 'offen' as const } : {}) }
  return JSON.stringify(neu) === JSON.stringify(s?.modellVorn) ? undefined : neu
}
/** Chat von vor Welle 81 mit einer Wahl aus dem Menue: ergibt die Vorlage allein (so entschied Forge damals), was vorne steht, dann ist die Wahl
 *  laengst gesendet und der Chat bleibt, wie er ist. */
function wieFrueher(war: ModellVorn, damals: ModellVorn | undefined): boolean {
  return !damals || (war.stufe === damals.stufe && !!war.aus === !!damals.aus && !!war.an === !!damals.an)
}
