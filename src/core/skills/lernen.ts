// Welle 92 (Schritt 26): Skills lernen - mit Versionen, Rueckweg und Zahlen. Kleine Form, ohne neues Werkzeug und ohne Modellaufruf:
//   (B) Formpruefung einer SKILL.md (nur bei Maengeln ein Anhang an der Werkzeug-Ausgabe),
//   (C) vor jeder Aenderung bleibt die alte SKILL.md als Kopie in <skill>/.versionen/<Zeit>.md,
//   (D) Ruecknahme nur auf Klick: erst den jetzigen Stand kopieren, dann zurueckschreiben (damit ist auch die Ruecknahme umkehrbar),
//   (E) Zaehler je Skill: geladen, zuletzt, Auftraege mit gruenem Ende und solche, die nicht fertig wurden.
// Erkannt wird nur am Pfad (<Projekt>/.forge/skills/<name>/SKILL.md). Forge fordert das Modell nie von sich aus auf, Skills anzulegen.
// Reine Node-Funktionen ohne Electron; nichts hier darf werfen (ausser skillZurueck: die Meldung geht an den Benutzer).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { HARNESS_TAG } from '../prompts/harness-display'
import { SKILL_MAX_CHARS, SKILL_NAME_RE, normalizeSkillName, parseSkillHead, projectSkillsDir } from './store'

/** Unterordner eines Skills mit den frueheren Fassungen (versteckt: taucht weder als Beilage noch als Skill auf). */
export const VERSIONEN_ORDNER = '.versionen'
/** Kopf des Anhangs, wenn eine vom Modell geschriebene SKILL.md Maengel hat. */
export const HARNESS_SKILL_FORM_PREFIX = `${HARNESS_TAG} Skill-Form`
const DESCRIPTION_MAX = 200
const VERSION_RE = /^(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z(?:-(\d+))?\.md$/

/** Ordnername des Skills, wenn abs eine SKILL.md direkt unter <cwd>/.forge/skills/<ordner>/ ist, sonst ''. (Windows: Gross/Klein egal.) */
export function projektSkillOrdner(cwd: string, abs: string): string {
  if (!cwd || !abs) return ''
  const teile = relative(projectSkillsDir(cwd), abs).split(/[\\/]/)
  if (teile.length !== 2 || !teile[0] || teile[0] === '..' || teile[0]!.startsWith('.')) return ''
  return teile[1]!.toLowerCase() === 'skill.md' ? teile[0]! : ''
}

/** Rohinhalt einer Datei (Byte fuer Byte), null = gibt es nicht bzw. nicht lesbar. */
export function leseRoh(pfad: string): Buffer | null {
  try { return readFileSync(pfad) } catch { return null }
}

/**
 * Formpruefung einer SKILL.md: Liste der Maengel in einfachen Saetzen (leer = in Ordnung). ordner = Ordnername des Skills.
 * Geprueft wird nur, was Forge selbst braucht, damit der Skill in der Liste steht, gefunden und ganz geladen wird.
 */
export function pruefeSkillForm(md: string, ordner: string): string[] {
  const m: string[] = []
  const text = md.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  // nur melden, wenn der Skill wirklich nicht in der Liste steht (ein gültiger name im Kopf oder ein Ordner wie „Mein-Ablauf“ genügt der Liste)
  if (!SKILL_NAME_RE.test(ordner) && !parseSkillHead(text, ordner).name) m.push(`Der Ordnername „${ordner}“ ist ungültig (nur Kleinbuchstaben, Ziffern, „-“ und „_“) – so steht der Skill nicht in der Liste.`)
  const zeilen = text.split('\n')
  const mitRahmen = /^---\s*$/.test(zeilen[0] ?? '')
  if (mitRahmen && !zeilen.slice(1).some((z) => /^(---|\.\.\.)\s*$/.test(z))) {
    m.push('Der Kopf beginnt mit „---“, aber die schließende Zeile „---“ fehlt – Name und Beschreibung werden so nicht gelesen.')
  }
  const kopf = parseSkillHead(text, '')
  const nameRoh = /^name\s*:\s*(.*)$/im.exec(zeilen.slice(0, mitRahmen ? zeilen.length : 12).join('\n'))?.[1] ?? ''
  if (!kopf.name) m.push(nameRoh.trim() ? `„name: ${nameRoh.trim()}“ ist kein gültiger Skill-Name (nur Kleinbuchstaben, Ziffern, „-“ und „_“).` : 'Im Kopf fehlt die Zeile „name: <name>“.')
  else if (SKILL_NAME_RE.test(ordner) && kopf.name !== normalizeSkillName(ordner)) m.push(`„name: ${kopf.name}“ passt nicht zum Ordner „${ordner}“ – beide müssen gleich heißen.`)
  if (!kopf.description) m.push('Im Kopf fehlt „description: <ein Satz>“ – ohne sie weiß niemand, wann der Skill passt.')
  else {
    const lang = beschreibungsLaenge(text)
    if (lang > DESCRIPTION_MAX) m.push(`Die Beschreibung ist ${lang} Zeichen lang; in der Liste stehen nur die ersten ${DESCRIPTION_MAX}.`)
  }
  if (!kopf.body) m.push('Die Anleitung ist leer – unter dem Kopf steht kein Text.')
  else if (kopf.body.length > SKILL_MAX_CHARS) m.push(`Die Anleitung ist ${kopf.body.length} Zeichen lang; geladen werden nur die ersten ${SKILL_MAX_CHARS}. Kürzen oder Teile als Beilage in den Skill-Ordner legen.`)
  return m
}

/** Ungekuerzte Laenge der Beschreibung (parseSkillHead schneidet bei 200 ab). */
function beschreibungsLaenge(text: string): number {
  const zeilen = text.split('\n')
  const i = zeilen.findIndex((z) => /^description\s*:/i.test(z))
  if (i < 0) return 0
  let wert = zeilen[i]!.replace(/^description\s*:\s*/i, '').trim()
  if (/^[>|][+-]?\d*$/.test(wert)) wert = ''
  for (let k = i + 1; k < zeilen.length && /^\s+\S/.test(zeilen[k]!); k++) wert += ` ${zeilen[k]!.trim()}`
  return wert.replace(/\s+/g, ' ').trim().replace(/^(["'])(.*)\1$/, '$2').length
}

/** Anhang fuer die Werkzeug-Ausgabe ('' = Form in Ordnung, nichts anhaengen). */
export function skillFormHinweis(md: string, ordner: string): string {
  const m = pruefeSkillForm(md, ordner)
  return m.length ? `${HARNESS_SKILL_FORM_PREFIX} (${ordner}): ${m.length === 1 ? 'ein Mangel' : `${m.length} Mängel`}\n${m.map((x) => `- ${x}`).join('\n')}` : ''
}

// ---- (C) Versionen ------------------------------------------------------------------------------------------------------------

export interface SkillVersion {
  /** Dateiname in .versionen (z. B. 2026-05-01T10-20-30-123Z.md). */
  id: string
  /** Zeitpunkt, zu dem diese Fassung abgeloest wurde (ms). */
  zeit: number
}

function zeitAus(id: string): { zeit: number; nr: number } | null {
  const t = VERSION_RE.exec(id)
  if (!t) return null
  const zeit = Date.UTC(+t[1]!, +t[2]! - 1, +t[3]!, +t[4]!, +t[5]!, +t[6]!, +t[7]!)
  return Number.isFinite(zeit) ? { zeit, nr: t[8] ? +t[8] : 0 } : null
}

/** Fruehere Fassungen einer SKILL.md, neueste zuerst. Wirft nie. */
export function skillVersionen(skillMd: string): SkillVersion[] {
  let namen: string[] = []
  try { namen = readdirSync(join(dirname(skillMd), VERSIONEN_ORDNER)) } catch { return [] }
  return namen
    .map((id) => ({ id, z: zeitAus(id) }))
    .filter((x): x is { id: string; z: { zeit: number; nr: number } } => !!x.z)
    .sort((a, b) => b.z.zeit - a.z.zeit || b.z.nr - a.z.nr)
    .map((x) => ({ id: x.id, zeit: x.z.zeit }))
}

/**
 * Legt alt (den Inhalt VOR einer Aenderung) als Kopie ab. Gibt die id zurueck, null = nichts abgelegt (Fehler). Der Name ist die Zeit;
 * zwei Aenderungen in derselben Millisekunde bekommen "-1", "-2" … Nichts wird ueberschrieben oder aufgeraeumt.
 */
export function sichereVersion(skillMd: string, alt: Buffer, jetzt = Date.now()): string | null {
  try {
    const dir = join(dirname(skillMd), VERSIONEN_ORDNER)
    mkdirSync(dir, { recursive: true })
    const stamm = new Date(jetzt).toISOString().replace(/[:.]/g, '-')
    let id = `${stamm}.md`
    for (let n = 1; existsSync(join(dir, id)); n++) id = `${stamm}-${n}.md`
    writeFileSync(join(dir, id), alt, { flag: 'wx' })
    return id
  } catch {
    return null
  }
}

/** Nach einer Aenderung durch ein Werkzeug: war vorher etwas da und ist es jetzt anders, bleibt das Alte als Kopie. */
export function sichereNachAenderung(skillMd: string, vorher: Buffer | null): string | null {
  if (!vorher) return null // neu angelegt: es gibt nichts Altes
  const jetzt = leseRoh(skillMd)
  if (jetzt && jetzt.equals(vorher)) return null
  return sichereVersion(skillMd, vorher)
}

/**
 * (D) Ruecknahme auf Klick: schreibt die Fassung id zurueck in die SKILL.md. Vorher bleibt der jetzige Stand als neue Kopie (gesichert) -
 * die Ruecknahme laesst sich also genauso zuruecknehmen. Wirft mit deutscher Meldung, wenn es die Fassung nicht gibt.
 */
export function skillZurueck(skillMd: string, id: string): { gesichert: string | null } {
  if (basename(id) !== id || !VERSION_RE.test(id)) throw new Error('Diese Fassung gibt es nicht.')
  const quelle = join(dirname(skillMd), VERSIONEN_ORDNER, id)
  const alt = leseRoh(quelle)
  if (!alt) throw new Error('Diese Fassung gibt es nicht mehr.')
  const jetzt = leseRoh(skillMd)
  let gesichert: string | null = null
  if (jetzt && !jetzt.equals(alt)) {
    gesichert = sichereVersion(skillMd, jetzt)
    if (!gesichert) throw new Error('Der jetzige Stand ließ sich nicht sichern – es wurde nichts geändert.')
  }
  // erst daneben schreiben, dann umbenennen: nie eine halb geschriebene SKILL.md
  const neben = `${skillMd}.zurueck-${process.pid}`
  try {
    writeFileSync(neben, alt)
    renameSync(neben, skillMd)
  } catch (e) {
    try { rmSync(neben, { force: true }) } catch { /* bleibt liegen */ } // keine Hilfsdatei im Skill-Ordner zurücklassen
    throw new Error(`Die Anleitung ließ sich nicht zurückschreiben (${(e as NodeJS.ErrnoException).code ?? 'Fehler'}) – ist die Datei in einem anderen Programm geöffnet? Die früheren Fassungen sind noch da.`)
  }
  return { gesichert }
}

// ---- (E) Zaehler --------------------------------------------------------------------------------------------------------------

export interface SkillZahlen {
  /** so oft mit use_skill geladen */
  geladen: number
  /** zuletzt geladen (ms), 0 = nie */
  zuletzt: number
  /** Auftraege, in denen der Skill geladen war und die mit gruener Pruefung endeten */
  gruen: number
  /** Auftraege, in denen der Skill geladen war und die nicht fertig wurden */
  rot: number
}
export type SkillEreignis = 'geladen' | 'gruen' | 'rot'
interface ZahlenDatei { v: 1; skills: Record<string, SkillZahlen> }

const zahl = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.floor(x) : 0)

/** Alle Zaehler (Schluessel = Pfad der SKILL.md). Fehlende oder kaputte Datei = leer. Wirft nie. */
export function leseSkillZahlen(datei: string): Record<string, SkillZahlen> {
  try {
    const roh = JSON.parse(readFileSync(datei, 'utf8')) as Partial<ZahlenDatei>
    const out: Record<string, SkillZahlen> = {}
    for (const [k, v] of Object.entries(roh.skills ?? {})) out[k] = { geladen: zahl(v?.geladen), zuletzt: zahl(v?.zuletzt), gruen: zahl(v?.gruen), rot: zahl(v?.rot) }
    return out
  } catch {
    return {}
  }
}

/** Zaehlt ein Ereignis fuer den Skill mit dieser SKILL.md. Nur Zahlen, kein Inhalt. Wirft nie. */
export function zaehleSkill(datei: string, skillMd: string, was: SkillEreignis, jetzt = Date.now()): void {
  try {
    const skills = leseSkillZahlen(datei)
    const z = skills[skillMd] ?? { geladen: 0, zuletzt: 0, gruen: 0, rot: 0 }
    if (was === 'geladen') { z.geladen++; z.zuletzt = jetzt } else z[was]++
    skills[skillMd] = z
    mkdirSync(dirname(datei), { recursive: true })
    const neben = `${datei}.${process.pid}.tmp`
    writeFileSync(neben, JSON.stringify({ v: 1, skills } satisfies ZahlenDatei, null, 1), 'utf8')
    renameSync(neben, datei)
  } catch {
    // Zaehlen darf nie einen Auftrag stoeren
  }
}
