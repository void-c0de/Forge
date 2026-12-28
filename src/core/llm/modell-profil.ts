// Welle 78: Modell-Profil - was ein Modell beim Nachdenken wirklich kann, abgelesen an seiner eigenen Chat-Vorlage (GET /props
// chat_template). Grundsatz: Forge schickt ein Feld nur, wenn belegt ist, dass dieses Modell es versteht. Sonst schickt es nichts und die
// Vorgabe des Servers gilt. Qwen 3.x und Qwen 4 behalten ihre feste Sendeweise (openai-client.ts istQwen).
// Rein: gerendert wird ueber eine mitgegebene Funktion (vorlage.ts: @huggingface/jinja in einem eigenen Thread). Auch die App nutzt die Datei.
import type { EffortChoice, ReasoningEffort } from '../types'

export interface VorlagenAuftrag {
  messages: object[]
  tools?: object[]
  add_generation_prompt?: boolean
  /** Felder fuer die Vorlage (enable_thinking, reasoning_effort, preserve_thinking). */
  felder?: Record<string, unknown>
}
/** Rendert mehrere Auftraege; null = die Vorlage lehnt ab bzw. kann das nicht. */
export type Zeichner = (auftraege: VorlagenAuftrag[]) => Promise<(string | null)[]>

export interface ModellProfil {
  /** Fassung dieser Auswertung (aendert sie sich, wird neu gelesen). */
  v: number
  /** Kurzzeichen der Vorlage - eine andere Vorlage heisst: neu lesen. */
  vorlage: string
  /** Architektur laut Server, falls gemeldet (erkennt Qwen auch bei eigenem Namen schon vor dem Laden). */
  arch?: string
  /** Lief zuletzt auf llama-server (nur dort schaltet Denk-Budget 0 das Nachdenken ab) - fuers Menue, solange es nicht geladen ist. */
  llama?: boolean
  /** Welle 81: lief zuletzt auf Strata (siehe denkbild). */
  strata?: boolean
  /** Kennt die Vorlage Nachdenken ueberhaupt? */
  denkt: boolean
  /** Denkstufen, die das Modell kennt (aufsteigend). Leer = keine Wahl. */
  stufen: string[]
  /** Stufe, die ohne Angabe gilt. */
  vorgabe?: string
  /** Stufe, die Nachdenken abschaltet (z. B. "none", "no_think"). */
  aus?: string
  /** Ohne Angabe denkt das Modell gar nicht nach (Vorgabe "none"). */
  vorgabeAus?: boolean
  /** Von der Vorlage abgelehnte Stufen. */
  abgelehnt: string[]
  /** Welle 81: die Vorlage schreibt jede Stufe ungeprueft in den Prompt, ohne zu sagen, welche es gibt. */
  reicht?: boolean
  /** Welle 81: ohne Stufe (null) laesst die Vorlage den Block mit der Stufe ganz weg. */
  ohneStufe?: boolean
  /** Stufe steht am Prompt-Anfang: je Chat fest halten. */
  stufeVorne: boolean
  /** enable_thinking=false erlaubt bei diesen Stufen ('' = ohne Stufe). Leer = die Vorlage kennt den Schalter nicht. */
  schalter: string[]
  /** ... und dabei aendert sich nur das Ende: darf je Runde wechseln. */
  schalterHinten: string[]
  /** Runde N ist Anfang von Runde N+1 (null = nicht pruefbar). */
  anhaengen: boolean | null
  /** Dasselbe mit Denktext und neuer Benutzer-Nachricht. */
  anhaengenDenktext: boolean | null
  /** preserve_thinking=true haelt den Denktext (nur geprueft, wenn er sonst wegfaellt). */
  preserveHilft?: boolean
  /** Mitgeschickter Denktext erscheint im Prompt. */
  zeigtDenktext: boolean
}

/** Welle 81: 2 (reicht, ohneStufe). Aeltere Profile gelten weiter, bis die Vorlage wieder gelesen ist (main/modell-profile.ts). */
export const PROFIL_FASSUNG = 2
/** Groessere Vorlagen liest Forge nicht (echte haben 1 bis 30 KB). */
export const VORLAGE_MAX_ZEICHEN = 256 * 1024

const STUFEN = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
const AUS_STUFEN = ['none', 'off', 'no_think'] as const
const UNSINN = 'forgeprobe'
const rang = (s: string): number => (STUFEN as readonly string[]).indexOf(s)

/** Kurzzeichen eines Textes (FNV-1a, nur zum Wiedererkennen). */
export function kurzzeichen(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return `${(h >>> 0).toString(16)}-${text.length}`
}

const SYS = 'Selbsttest von Forge. Du bist ein Testassistent.'
const DENK = 'Ich lese zuerst die Datei.'
const WERKZEUG = { type: 'function', function: { name: 'read_file', description: 'Datei lesen', parameters: { type: 'object', properties: { path: { type: 'string', description: 'Pfad' } }, required: ['path'] } } }

/** Werkzeug-Angaben als Objekt oder als Text, ganz ohne Werkzeuge, dazu ohne Systemprompt (Gemma 2) - die erste, die die Vorlage nimmt. */
const ARTEN = ['objekt', 'text', 'ohne', 'ohneSystem'] as const
type Art = (typeof ARTEN)[number]
/** Erfundene Unterhaltung (nie Chatdaten): Runde 1 und dieselbe eine Runde spaeter, je mit und ohne Denktext. */
function gespraech(art: Art): { r1: object[]; r2: object[]; r1d: object[]; r2d: object[]; tools?: object[] } {
  const args = art === 'objekt' ? { path: 'beispiel.txt' } : '{"path":"beispiel.txt"}'
  const ohneWerkzeug = art === 'ohne' || art === 'ohneSystem'
  const antwort = ohneWerkzeug
    ? [{ role: 'assistant', content: 'Welche Datei?' }, { role: 'user', content: 'beispiel.txt' }]
    : [{ role: 'assistant', content: '', tool_calls: [{ id: 'call00001', type: 'function', function: { name: 'read_file', arguments: args } }] }, { role: 'tool', tool_call_id: 'call00001', name: 'read_file', content: '1|Hallo Welt' }]
  const r1: object[] = [...(art === 'ohneSystem' ? [] : [{ role: 'system', content: SYS }]), { role: 'user', content: 'Lies bitte die Datei beispiel.txt.' }, ...antwort]
  const r2 = [...r1, { role: 'assistant', content: 'Die Datei enthält „Hallo Welt“.' }, { role: 'user', content: 'Danke, das reicht.' }]
  const mit = (ms: object[]): object[] => ms.map((m, i) => ((m as { role: string }).role === 'assistant' ? { ...m, reasoning_content: i < r1.length ? DENK : 'Der Inhalt ist klar.' } : m))
  return { r1, r2, r1d: mit(r1), r2d: mit(r2), ...(ohneWerkzeug ? {} : { tools: [WERKZEUG] }) }
}

/** Stellen der Vorlage, an denen es um die Denkstufe geht (Laenge begrenzt: auch eine kaputte Vorlage kostet kaum Zeit). */
const stufenStellen = (vorlage: string): string => [...vorlage.matchAll(/\{[%{][\s\S]{0,600}?[%}]\}/g)].map((m) => m[0]).filter((t) => /effort/i.test(t)).join('\n')

/** Ist kurz derselbe Text wie lang, nur mit einem herausgenommenen Stueck? */
function laesstWeg(lang: string, kurz: string | null | undefined): boolean {
  if (typeof kurz !== 'string' || kurz.length >= lang.length) return false
  let i = 0
  while (i < kurz.length && kurz[i] === lang[i]) i++
  return lang.endsWith(kurz.slice(i))
}

/**
 * Profil aus der Vorlage: alles wird durch Rendern belegt, nicht aus dem Text geraten. null = nicht lesbar (dann gilt "unbekannt").
 */
export async function ermittleProfil(vorlage: string, zeichne: Zeichner): Promise<ModellProfil | null> {
  if (!vorlage.trim() || vorlage.length > VORLAGE_MAX_ZEICHEN) return null
  let g = gespraech('objekt')
  let grund: string | null = null
  for (const art of ARTEN) {
    g = gespraech(art)
    grund = (await zeichne([{ messages: g.r1d, tools: g.tools, add_generation_prompt: true }]))[0] ?? null
    if (grund !== null) break
  }
  if (grund === null) return null

  const auftrag = (messages: object[], gen: boolean, felder: Record<string, unknown>): VorlagenAuftrag => ({ messages, tools: g.tools, add_generation_prompt: gen, felder })
  const stufe = (s: string): Record<string, unknown> => (s ? { reasoning_effort: s } : {})
  const namen = ['', UNSINN, ...STUFEN, ...AUS_STUFEN]
  // je Stufe: ohne/mit Antwort-Beginn, dasselbe mit enable_thinking=false; dazu enable_thinking=true ohne Stufe und die Stufe null
  const roh = await zeichne([
    ...namen.flatMap((n) => [auftrag(g.r1d, false, stufe(n)), auftrag(g.r1d, true, stufe(n)), auftrag(g.r1d, false, { ...stufe(n), enable_thinking: false }), auftrag(g.r1d, true, { ...stufe(n), enable_thinking: false })]),
    auftrag(g.r1d, false, { enable_thinking: true }), auftrag(g.r1d, true, { enable_thinking: true }), auftrag(g.r1d, false, { reasoning_effort: null })
  ])
  const bild = new Map(namen.map((n, i) => [n, { rumpf: roh[i * 4] ?? null, ganz: roh[i * 4 + 1] ?? null, ausRumpf: roh[i * 4 + 2] ?? null, ausGanz: roh[i * 4 + 3] ?? null }]))
  const von = (n: string): { rumpf: string | null; ganz: string | null; ausRumpf: string | null; ausGanz: string | null } => bild.get(n)!
  const ohne = von('')
  if (ohne.rumpf === null || ohne.ganz === null) return null

  // ---- Denkstufen ----
  const quatsch = von(UNSINN)
  const prueft = quatsch.ganz === null // Vorlage lehnt Unbekanntes ab: was sie annimmt, kennt sie
  const reicht = !prueft && quatsch.ganz!.includes(UNSINN) && !ohne.ganz.includes(UNSINN) // Wert landet ungeprueft im Prompt
  const liest = prueft || quatsch.ganz !== ohne.ganz || [...STUFEN, ...AUS_STUFEN].some((s) => von(s).ganz !== ohne.ganz)
  const stellen = stufenStellen(vorlage)
  const genannt = (s: string): boolean => stellen.includes(`'${s}'`) || stellen.includes(`"${s}"`)
  const kennt = (s: string): boolean => {
    if (!liest || von(s).ganz === null) return false
    return prueft || genannt(s) || (!reicht && von(s).ganz !== quatsch.ganz)
  }
  const gleich = (a: string, b: string): boolean => von(a).ganz === von(b).ganz && von(a).rumpf === von(b).rumpf
  const angenommen = STUFEN.filter(kennt)
  // Zwei Namen fuer dasselbe: nur der hoehere zaehlt (Qwen 3.8: high = xhigh) - gibt es darueber noch max, der kleinere (DeepSeek), sonst
  // waere max nie zu erreichen
  const maxEigen = angenommen.includes('max') && !gleich('xhigh', 'max')
  const doppelt = (s: string, t: string): boolean => s !== t && gleich(s, t) && (maxEigen && (s === 'xhigh' || t === 'xhigh') ? s === 'xhigh' : rang(s) < rang(t))
  let stufen: string[] = angenommen.filter((s) => !angenommen.some((t) => doppelt(s, t)))
  const vorgabe = stufen.find((s) => gleich(s, ''))
  if (stufen.length === 1 && vorgabe) stufen = [] // nichts zu waehlen
  // Ist "none" schon die Vorgabe (Mistral Small 4), muss der Prompt das auch zeigen
  const vorgabeAus = AUS_STUFEN.find((s) => kennt(s) && gleich(s, '') && new RegExp(`\\b${s}\\b`).test(ohne.ganz!))
  const aus = AUS_STUFEN.find((s) => kennt(s) && von(s).ganz !== ohne.ganz) ?? vorgabeAus
  const gezeigt = ['', ...stufen]
  const stufeVorne = [...stufen, ...(aus ? [aus] : []), ...(reicht ? [UNSINN] : [])].some((s) => von(s).rumpf !== ohne.rumpf)

  // ---- Schalter enable_thinking ----
  const an = { rumpf: roh[namen.length * 4] ?? null, ganz: roh[namen.length * 4 + 1] ?? null }
  const wirkt = gezeigt.some((n) => von(n).ausGanz !== null && von(n).ausGanz !== von(n).ganz) || (ohne.ausGanz !== null && an.ganz !== null && ohne.ausGanz !== an.ganz)
  const schalter = wirkt ? gezeigt.filter((n) => von(n).ausGanz !== null && von(n).ausRumpf !== null) : []
  const schalterHinten = schalter.filter((n) => von(n).ausRumpf === von(n).rumpf && (n !== '' || an.rumpf === null || an.rumpf === von(n).rumpf))

  // ---- Bleibt Frueheres beim Anhaengen stehen? ----
  const [a1, a2, d1, d2, p1, p2] = await zeichne([
    auftrag(g.r1, false, {}), auftrag(g.r2, false, {}), auftrag(g.r1d, false, {}), auftrag(g.r2d, false, {}),
    auftrag(g.r1d, false, { preserve_thinking: true }), auftrag(g.r2d, false, { preserve_thinking: true })
  ])
  const setztFort = (a: string | null | undefined, b: string | null | undefined): boolean | null => (typeof a === 'string' && typeof b === 'string' ? b.startsWith(a) : null)
  const anhaengenDenktext = setztFort(d1, d2)
  return {
    v: PROFIL_FASSUNG,
    vorlage: kurzzeichen(vorlage),
    denkt: schalter.length > 0 || stufen.length > 0 || !!aus || liest || !!d1?.includes(DENK) || /<think|\[THINK\]/i.test(vorlage),
    stufen,
    ...(vorgabe ? { vorgabe } : {}),
    ...(aus ? { aus } : {}),
    ...(vorgabeAus ? { vorgabeAus: true } : {}),
    abgelehnt: STUFEN.filter((s) => von(s).ganz === null),
    ...(reicht ? { reicht: true } : {}),
    ...(laesstWeg(ohne.rumpf, roh[namen.length * 4 + 2]) ? { ohneStufe: true } : {}),
    stufeVorne,
    schalter,
    schalterHinten,
    anhaengen: setztFort(a1, a2),
    anhaengenDenktext,
    ...(anhaengenDenktext === false ? { preserveHilft: setztFort(p1, p2) === true && !!p1?.includes(DENK) } : {}),
    zeigtDenktext: !!d1?.includes(DENK)
  }
}

/** Gemerktes Profil pruefen (Datei von Hand geaendert, fremde Fassung): undefined = neu lesen. */
export function profilLesbar(x: unknown): ModellProfil | undefined {
  const p = x as ModellProfil | null | undefined
  const liste = (l: unknown): boolean => Array.isArray(l) && l.every((s) => typeof s === 'string')
  return !!p && typeof p === 'object' && p.v >= 1 && p.v <= PROFIL_FASSUNG && typeof p.vorlage === 'string' && typeof p.denkt === 'boolean' && liste(p.stufen) && liste(p.schalter) && liste(p.schalterHinten) && liste(p.abgelehnt) ? p : undefined
}

/** Ist belegt, was diese Stufe mit dem Prompt macht? ('' = keine Stufe.) Woerter, die nur in der Modell-Liste stehen, kennt das Profil nicht. */
export const kenntStufe = (p: ModellProfil, s: string): boolean => !s || s === p.aus || p.stufen.includes(s)

// ---- Liste vor Vorlage ----

/** Welle 81: was die Modell-Liste des Servers ueber die Denkstufen sagt (modell-liste.ts). Was fehlt, sagt die Vorlage. */
export interface ListenStufen {
  /** Alle Stufen in der Reihenfolge der Anzeige, samt der zum Abschalten. Leer = keine Stufen. */
  stufen?: string[]
  /** Gilt ohne Angabe. */
  vorgabe?: string
  /** Heisst „nicht nachdenken“. */
  aus?: string
}

/** Welle 81: was fuer ein Modell gilt - Modell-Liste vor Chat-Vorlage. Wie etwas geschickt wird, sagt weiter die Vorlage. */
export interface Denkbild extends Pick<ModellProfil, 'denkt' | 'stufen' | 'vorgabe' | 'aus' | 'vorgabeAus' | 'schalter' | 'schalterHinten'> {
  /** Reihenfolge der Modell-Liste (samt aus). */
  reihe?: string[]
  /** Das Wort zum Abschalten geht woertlich hinaus (sonst ueber den Schalter der Vorlage). */
  ausWort?: boolean
  /** Die Vorgabe der Liste ist nicht die der Vorlage: mitschicken, sonst gaelte sie nicht. */
  vorgabeSenden?: boolean
  /** Was gilt, wenn nichts geschickt wird. */
  ohne?: string
  /** Die Vorlage nimmt jede Stufe, nennt aber keine, und die Liste auch nicht. */
  offen?: boolean
}

/** strata: der Modell-Server ist Strata. undefined = ueber dieses Modell ist noch nichts bekannt. */
export function denkbild(p: ModellProfil | undefined, liste?: ListenStufen, strata = false): Denkbild | undefined {
  const l = liste?.stufen
  if (!p && !l) return undefined
  // Strata schliesst das Denken bei "none" selbst - aber nur bei Vorlagen, die dafuer den Stufen-Block weglassen (NemoChonk). Bei anderen heisst
  // "none" dort nur „kurz“ (Muse) oder laeuft ueber den Schalter der Vorlage.
  const vonStrata = strata && p?.ohneStufe && !p.aus && !p.schalter.length ? 'none' : undefined
  const inListe = liste?.aus ?? [p?.aus, ...AUS_STUFEN].find((w) => w !== undefined && l?.includes(w))
  const aus = inListe ?? (l && !l.length ? undefined : p?.aus ?? vonStrata)
  const stufen = (l ?? p!.stufen).filter((s) => s !== aus && s !== 'off') // „off“ ist Forges eigenes Zeichen fuers Abschalten
  const vorlage = l && !l.length ? undefined : p?.vorgabeAus ? p.aus : p?.vorgabe
  const genannt = liste?.vorgabe && (liste.vorgabe === aus || stufen.includes(liste.vorgabe)) ? liste.vorgabe : undefined
  const vorgabe = genannt ?? (l && vorlage !== aus && !stufen.includes(vorlage ?? '') ? undefined : vorlage)
  return {
    denkt: (p?.denkt ?? false) || stufen.length > 0 || !!aus,
    stufen,
    ...(vorgabe && vorgabe !== aus ? { vorgabe } : {}),
    ...(aus ? { aus } : {}),
    ...(aus && vorgabe === aus ? { vorgabeAus: true } : {}),
    schalter: p?.schalter ?? [],
    schalterHinten: p?.schalterHinten ?? [],
    ...(l ? { reihe: l } : {}),
    // Kennt die Vorlage das Wort nicht, hat aber einen Schalter, dann eben ueber den
    ...((inListe && (!p?.schalter.length || p.aus === inListe)) || (aus && aus === vonStrata) ? { ausWort: true } : {}),
    ...(genannt && genannt !== vorlage ? { vorgabeSenden: true } : {}),
    ...(vorlage ?? vorgabe ? { ohne: vorlage ?? vorgabe } : {}),
    ...(!l && p?.reicht && !p.stufen.length ? { offen: true } : {})
  }
}

// ---- Was wird gesendet? ----

/** Stufe fuer die Wahl des Benutzers: genau sie, sonst die naechstliegende bekannte. '' = nichts schicken (Vorgabe des Modells). */
export function stufeFuer(p: Pick<Denkbild, 'stufen' | 'vorgabe' | 'aus' | 'vorgabeSenden'>, wahl: ReasoningEffort): string {
  if (p.stufen.includes(wahl)) return wahl
  const ohne = p.vorgabeSenden ? p.vorgabe ?? p.aus ?? '' : ''
  const w = rang(wahl)
  const bekannt = p.stufen.filter((s) => rang(s) >= 0)
  if (wahl === 'medium' || w < 0 || !bekannt.length) return ohne // „medium“ kennt das Modell nicht: seine Vorgabe
  const lieber = w <= rang('low') ? -1 : 1 // gleich weit weg: unten die kleinere, sonst die groessere
  return bekannt.sort((a, b) => Math.abs(rang(a) - w) - Math.abs(rang(b) - w) || (rang(b) - rang(a)) * lieber)[0]!
}

/** Was je Chat am Prompt-Anfang feststeht. */
export interface ModellVorn {
  /** Gesendete Denkstufe, '' = keine. */
  stufe: string
  /** enable_thinking=false fuer den ganzen Chat (nur, wenn das den Anfang aendert). */
  aus?: boolean
  /** enable_thinking=true: im Menue ausdruecklich „An“ gewaehlt (mancher Server denkt sonst nicht nach). */
  an?: boolean
}

export function modellVorn(p: Denkbild | undefined, wahl: ReasoningEffort, nieDenken: boolean): ModellVorn {
  if (!p) return { stufe: '' }
  const stufe = stufeFuer(p, wahl)
  if (!nieDenken && !(p.aus && wahl === p.aus)) return { stufe } // das Wort zum Abschalten selbst gewaehlt (die Liste nannte es erst spaeter so)
  if (p.ausWort && p.aus) return { stufe: p.aus }
  if (p.schalterHinten.includes(stufe)) return { stufe }
  if (p.schalter.includes(stufe)) return { stufe, aus: true }
  if (p.schalter.includes('')) return { stufe: '', ...(p.schalterHinten.includes('') ? {} : { aus: true }) }
  return { stufe: p.aus ?? stufe }
}

// ---- Auswahl im Modell-Menue (PC und App) ----
export interface AufwandAngebot {
  /** Angebotene Punkte in Reihenfolge: die Stufen woertlich, 'off' = Abschalten. Leer = nichts zu waehlen. */
  wahl: EffortChoice[]
  /** Welcher Punkt bei welcher gespeicherten Stufe gilt ('' = es wird nichts geschickt, '?' = ein Wort, das dieses Modell nicht kennt). Ein Wort, das
   *  nicht in wahl steht, gilt trotzdem (Qwen: die Liste nennt nicht, was hinausgeht). */
  zeigt: Record<string, EffortChoice>
  /** Name eines Punktes, wo er nicht der Wert selbst ist (Wort zum Abschalten, An, Vorgabe). Fehlt = aelterer PC. */
  namen?: Record<string, string>
  /** Abschalten geht, ohne den Anfang des Prompts zu aendern (es gilt also auch dann, wenn vorne eine Stufe stehen bleibt). */
  ausHinten?: boolean
  /** Es gibt vielleicht mehr Stufen, sie stehen aber nirgends. */
  offen?: boolean
}

/** nullIstAus: Denk-Budget 0 heisst bei diesem Server "gar nicht nachdenken" (llama-server). gesendet: was bei einer Wahl wirklich hinausgeht
 *  ('' = nichts) - Qwen hat seine eigene Sendeweise. */
export function aufwandAngebot(p: Denkbild, nullIstAus: boolean, gesendet: (wahl: ReasoningEffort) => string = (w) => stufeFuer(p, w)): AufwandAngebot {
  const kannAus = !!p.aus || (p.denkt && (p.schalter.length > 0 || nullIstAus))
  const ohne = p.ohne ?? (p.vorgabeAus ? p.aus : p.vorgabe)
  const stufen = p.stufen.filter((s) => gesendet(s) === s)
  // „medium“ steht fuer die Vorgabe des Modells, wenn es keine solche Stufe hat - anbieten nur, wenn sie sonst nirgends stuende
  const mitte = !stufen.includes('medium') && (stufen.length ? !p.vorgabe && !p.vorgabeAus : kannAus || (!!p.offen && !!ohne))
  const imPlatz = !!p.aus && !!p.reihe?.includes(p.aus)
  const reihe = imPlatz ? p.reihe!.filter((s) => s === p.aus || stufen.includes(s)).map((s) => (s === p.aus ? 'off' : s)) : stufen
  const wahl: EffortChoice[] = [...(kannAus && !imPlatz ? ['off'] : []), ...(mitte ? ['medium'] : []), ...reihe]
  const zeigt: AufwandAngebot['zeigt'] = {}
  for (const w of ['', '?', ...STUFEN, ...(p.aus ? [p.aus] : [])]) {
    const s = w === p.aus ? w : (w && gesendet(w)) || ohne || ''
    const eigenes = stufen.length > 0 && !!w && gesendet(w) === s && (!mitte || s !== gesendet('medium')) // geht so hinaus, steht aber nicht in der Liste
    const punkt = stufen.includes(s) ? s : s && s === p.aus ? 'off' : eigenes ? s : mitte ? 'medium' : undefined
    if (punkt) zeigt[w] = punkt
  }
  return {
    wahl, zeigt,
    namen: { ...(kannAus ? { off: p.aus ?? 'Aus' } : {}), ...(mitte ? { medium: (stufen.length ? gesendet('medium') : '') || ohne || (stufen.length ? 'Vorgabe' : 'An') } : {}) },
    ...(nullIstAus || (!p.ausWort && p.schalterHinten.length > 0) ? { ausHinten: true } : {}),
    ...(p.offen ? { offen: true } : {})
  }
}
