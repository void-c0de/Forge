// Welle 74: neuen Chat anlegen (docs/design/DESIGN.md, "Chats ordnen und benennen" → Anlegen). „Neuer Chat“ = ohne Projekt, „+“ am Projekt
// = in diesem Projekt. Die Zeile steht sofort da; je Ort genuegt ein leerer neuer Chat, noch einmal „Neuer Chat“ holt ihn nach oben.
// Eine Datei bekommt er erst mit der ersten Nachricht - bis dahin ist er ein Eintrag in state.entwuerfe, samt getipptem Text (drafts).
import type { Session, SessionSummary } from '../../../core/types'
import { istLeererChat, zuletztGeschrieben } from '../../../core/chat-ordnung'
import { chatPlace } from '../../../core/project-root'
import { entwurfHier, entwurfId, wurdeChat, type Entwurf } from '../lib/leiste'
import { setzeZu } from './chatliste'
import { merkeEntwurf } from './entwuerfe'
import { anhaengeUmziehen, anhaengeVon } from './anhaenge'
import { ordnerStand, setzeEntwurfOrdner } from './ordner'
import { NEUER_CHAT, zitateUmziehen, zitateVon } from './zitate'
import { abonniere, entwurfAnzeigen, getState, patchState, sessionFilter, setDraft, setSessionFilter, trashSessionWithUndo } from './store'

const offen = (): Entwurf | undefined => { const s = getState(); return s.session ? undefined : s.entwuerfe.find((e) => e.id === s.entwurf) }
/** Projekt, unter dem ein Chat mit diesem Ordner steht ('' = „Ohne Projekt“). */
const blockVon = (cwd: string): string => { const at = chatPlace({ cwd, ...(cwd ? {} : { noFolder: true }) }, getState().projects); return at.kind === 'project' ? at.cwd : '' }

/** Selbst gewaehlte Ordner des offenen neuen Chats an ihm festhalten: beim Waehlen und bevor etwas anderes geoeffnet wird. */
export function ordnerMerken(): void {
  const e = offen()
  const ordner = ordnerStand().entwurf
  if (e && (e.ordner?.length || ordner.length)) patchState((s) => ({ entwuerfe: s.entwuerfe.map((x) => (x.id === e.id ? { ...x, ordner } : x)) }))
}

let hoertAuf: (() => void) | null = null
/** Ab jetzt Ort, Zeit und Ordner der neuen Chats fuer den Neustart mitschreiben - egal wodurch sie sich aendern (umgezogen, nach oben geholt,
 *  Projekt geloescht). Gespeichert wird nur, was Text, Zitate oder eigene Ordner hat (main/entwuerfe.ts). */
export function merkeNeueChats(): void {
  hoertAuf?.()
  let zuletzt = getState().entwuerfe
  hoertAuf = abonniere(() => {
    const jetzt = getState().entwuerfe
    if (jetzt === zuletzt) return
    const alt = zuletzt
    zuletzt = jetzt
    for (const e of jetzt) if (!alt.includes(e)) merkeEntwurf(e.id, { ort: e.cwd, at: e.at, ordner: e.ordner ?? [] })
    for (const e of alt) if (!jetzt.some((x) => x.id === e.id)) merkeEntwurf(e.id, { text: '', zitate: [], dateien: [], erwaehnt: {}, ordner: [] })
  })
}
/** Steht in diesem neuen Chat noch gar nichts? Getipptes, Zitate und gewaehlte Ordner wirft Forge nie weg. */
const nochLeer = (e: Entwurf): boolean => !getState().drafts[e.id] && !zitateVon(e.id).length && !anhaengeVon(e.id).dateien.length && !e.ordner?.length

/** Die neue Zeile steht sofort da - eine Suche wuerde sie verstecken. */
const sucheWeg = (): void => { if (sessionFilter()) setSessionFilter('') }

function zeige(e: Entwurf): void {
  setzeEntwurfOrdner(e.cwd ? [] : e.ordner ?? [])
  entwurfAnzeigen(e)
  setzeZu(blockVon(e.cwd), false)
}

/** Neuer Chat; ohne cwd = ohne Projekt. */
export function neuerChat(cwd: string | null | undefined): void {
  ordnerMerken()
  const { entwuerfe, projects } = getState()
  const ort = cwd ?? ''
  const da = entwurfHier(entwuerfe, ort, projects)
  const e: Entwurf = { ...(da ?? { id: entwurfId() }), cwd: ort, at: Date.now() }
  sucheWeg()
  patchState((s) => ({ entwuerfe: [e, ...s.entwuerfe.filter((x) => x.id !== e.id)] }))
  zeige(e)
}

/** Zeile eines noch leeren neuen Chats anklicken: oeffnen, ohne ihn umzusortieren. */
export function oeffneEntwurf(id: string): void {
  if (offen()?.id === id) { entwurfAnzeigen(offen()!); return }
  ordnerMerken()
  const e = getState().entwuerfe.find((x) => x.id === id)
  if (e) zeige(e)
}

/** Projektleiste am Eingabefeld: der offene neue Chat zieht an seinen neuen Platz um. */
export function entwurfUmziehen(cwd: string | null): void {
  const e = offen()
  if (!e || e.cwd === (cwd ?? '')) return
  const neu: Entwurf = { ...e, cwd: cwd ?? '', at: Date.now() }
  patchState((s) => {
    const doppelt = entwurfHier(s.entwuerfe.filter((x) => x.id !== e.id && nochLeer(x)), neu.cwd, s.projects) // steht dort schon ein leerer, genuegt dieser hier
    return { entwuerfe: [neu, ...s.entwuerfe.filter((x) => x.id !== e.id && x !== doppelt)] }
  })
  setzeZu(blockVon(neu.cwd), false)
}

/** Leeren neuen Chat aus der Leiste nehmen (Entf bzw. Rechtsklick). */
export function entwurfWeg(id: string): void {
  const s = getState()
  const e = s.entwuerfe.find((x) => x.id === id)
  if (!e) return
  const warOffen = offen()?.id === id
  setDraft(id, '')
  zitateUmziehen(id, null)
  anhaengeUmziehen(id, null)
  if (warOffen) setzeEntwurfOrdner([])
  patchState((st) => ({ entwuerfe: st.entwuerfe.filter((x) => x.id !== id), ...(warOffen ? { entwurf: null, draftCwd: null } : {}) }))
  // derselbe Ort hat noch einen leeren Chat vom Handy? Er stand unter derselben Zeile und geht mit
  const leer = s.sessions.find((x) => istLeererChat(x) && !!entwurfHier([{ id, cwd: x.noFolder ? '' : x.cwd, at: 0 }], e.cwd, s.projects))
  if (leer) void trashSessionWithUndo(leer.id)
}

/** Auf dem Startbild getippt, ohne vorher „Neuer Chat“ zu druecken: Ab jetzt gibt es dafuer eine Zeile, sonst waere der Text beim Wechseln weg. */
export function startbildText(text: string, voll = text): void {
  if (!text.trim()) return
  const s = getState()
  const da = entwurfHier(s.entwuerfe, s.draftCwd ?? '', s.projects)
  if (da && !s.drafts[da.id]) { setDraft(da.id, text, voll); zitateUmziehen(NEUER_CHAT, da.id); anhaengeUmziehen(NEUER_CHAT, da.id); return } // eben „Neuer Chat“ gedrueckt: der Text kommt mit
  const ordner = s.draftCwd ? [] : ordnerStand().entwurf
  const e: Entwurf = { id: entwurfId(), cwd: s.draftCwd ?? '', at: Date.now(), ...(ordner.length ? { ordner } : {}) }
  sucheWeg()
  patchState((st) => ({ entwuerfe: [e, ...st.entwuerfe], ...(st.session || st.entwurf ? {} : { entwurf: e.id }) }))
  setDraft(e.id, text, voll)
  zitateUmziehen(NEUER_CHAT, e.id)
  anhaengeUmziehen(NEUER_CHAT, e.id)
}

/** Listeneintrag eines gerade angelegten Chats - die Zeile steht sofort da, nicht erst nach dem Neuladen der Liste. */
export function alsEintrag(s: Session): SessionSummary {
  return {
    id: s.id, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, createdAt: s.createdAt, lastUserAt: zuletztGeschrieben(s), messageCount: s.messages.length,
    ...(s.noFolder ? { noFolder: true } : {}), ...(s.project !== undefined ? { project: s.project } : {})
  }
}

/** Mit der ersten Nachricht wurde aus dem offenen neuen Chat ein echter. Liefert, was im Store zu aendern ist. */
export function ausEntwurfWirdChat(s: Session): Pick<ReturnType<typeof getState>, 'entwuerfe' | 'entwurf' | 'drafts' | 'sessions'> {
  const st = getState()
  const id = st.entwurf
  const drafts = { ...st.drafts }
  if (id) { wurdeChat(id, s.id); delete drafts[id] }
  return { entwuerfe: st.entwuerfe.filter((e) => e.id !== id), entwurf: null, drafts, sessions: [alsEintrag(s), ...st.sessions.filter((x) => x.id !== s.id)] }
}
