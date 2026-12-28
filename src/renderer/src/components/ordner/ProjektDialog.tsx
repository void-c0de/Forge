// Fenster „Neues Projekt“ und „Ordner verwalten …“ (dasselbe): Name und Ordner. Ordner aus der Liste, neu angelegt oder aus dem Explorer
// hineingezogen; je Ordner Rolle ändern und entfernen. Der erste ist der Hauptordner. Anlegen geht erst mit Name und Ordner. Vorlage: projDlg.
import React, { useEffect, useRef, useState } from 'react'
import type { ProjectFolder } from '../../../../core/types'
import Portal from '../ui/Portal'
import Menu, { type MenuEntry } from '../ui/Menu'
import { Icon } from '../ui/Icon'
import { OrdnerSymbol } from '../ui/Ordner'
import { useLayer, useReturnFocus } from '../../lib/layers'
import { errText, toast } from '../../state/store'
import { foldersApi, gezogeneOrdner, gleich, nameVon, ordnerStand, projektFensterZu, projektSpeichern, useOrdnerStand } from '../../state/ordner'
import { ZIEH_DATEI } from '../../state/ordner'
import OrdnerWahl from './OrdnerWahl'
import { kopierePfad } from './OrdnerMenue'

/** neu = dieser Ordner entsteht erst beim Anlegen (sein Name folgt dem Projektnamen, solange er nicht zur Liste gehoerte). */
interface Zeile extends ProjectFolder { neu?: boolean }

const trenner = (ort: string): string => (/^[A-Za-z]:|^\\\\/.test(ort) ? '\\' : '/')
export const unter = (ort: string, name: string): string => `${ort.replace(/[\\/]+$/, '')}${trenner(ort)}${name}`
/** Oberordner eines Pfads mit Trenner am Ende. */
export const ortVon = (path: string): string => { const t = trenner(path); const i = path.replace(/[\\/]+$/, '').lastIndexOf(t); return i > 0 ? path.slice(0, i + 1) : `${path}${t}` }
/** Aus dem Projektnamen ein gueltiger Ordnername. */
export const ordnerAus = (name: string): string => name.trim().replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-').replace(/[. ]+$/, '') || 'neues-projekt'

export default function ProjektDialogHost(): React.JSX.Element | null {
  const d = useOrdnerStand((s) => s.dialog)
  return d ? <ProjektDialog key={d.project ?? ''} project={d.project} danach={d.danach} /> : null
}

function RolleKnopf({ w, erster, orte, setzeOrt, setze, hierBauen }: { w: Zeile; erster: boolean; orte: string[]; setzeOrt: (o: string) => void; setze: (a: ProjectFolder['access']) => void; hierBauen: () => void }): React.JSX.Element {
  const ref = useRef<HTMLButtonElement>(null)
  const [auf, setAuf] = useState(false)
  const andererOrt = async (): Promise<void> => {
    const l = await foldersApi()?.pick({ multi: false, title: 'Wo soll der neue Ordner entstehen?' }).catch(() => undefined)
    if (l?.[0]) setzeOrt(unter(l[0], ''))
  }
  const eintraege: MenuEntry[] = !erster ? [
    { label: 'Nur lesen', desc: 'Forge schaut hinein, ändert nichts', checked: w.access === 'lesen', run: () => setze('lesen') },
    { label: 'Darf ändern', desc: 'Forge darf auch hier Dateien ändern', checked: w.access === 'aendern', run: () => setze('aendern') },
    { icon: 'folder', label: 'Hier bauen', desc: 'Wird der Hauptordner', run: hierBauen }
  ] : w.neu ? [
    { head: 'Neuen Ordner anlegen in' },
    ...orte.map((o) => ({ id: o, label: o, checked: gleich(o, ortVon(w.path)), run: () => setzeOrt(o) })),
    { sep: true }, { icon: 'folder', label: 'Anderer Ort …', run: () => void andererOrt() }
  ] : [{ head: 'Hauptordner: hier baut Forge' }, { icon: 'clip', label: 'Pfad kopieren', run: () => void kopierePfad(w.path) }]
  return (
    <>
      <button ref={ref} type="button" className="rolle" aria-haspopup="menu" aria-expanded={auf} title={erster ? 'Hauptordner: Hier baut Forge, hier laufen die Befehle.' : w.access === 'lesen' ? 'Forge darf hier nur lesen. Klick ändert das Recht.' : 'Forge darf hier auch ändern. Klick ändert das Recht.'} onClick={() => setAuf((x) => !x)}>
        <span>{erster ? 'Hier wird gebaut' : w.access === 'lesen' ? 'Nur lesen' : 'Darf ändern'}</span><Icon name="down" size={13} />
      </button>
      {auf && <Menu anchor={ref} placement="bottom-end" gap={4} label="Rolle des Ordners" onClose={() => setAuf(false)} entries={eintraege} />}
    </>
  )
}

export function ProjektDialog({ project, danach }: { project?: string; danach?: (cwd: string) => void }): React.JSX.Element {
  const [alt] = useState(() => ordnerStand().projekte.find((p) => project && gleich(p.path, project)))
  const [name, setName] = useState(alt?.name ?? '')
  const [liste, setListe] = useState<Zeile[]>(() => alt?.folders.map((f) => ({ path: f.path, access: f.access })) ?? (project ? [{ path: project, access: 'aendern' }] : []))
  const [anfang] = useState(() => ({ name, liste: JSON.stringify(liste) }))
  const [selbst, setSelbst] = useState(!!alt)
  const [orte, setOrte] = useState<string[]>([])
  const [ort, setOrt] = useState('')
  const [wahl, setWahl] = useState(false)
  const [zieht, setZieht] = useState(false)
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState('')
  const kasten = useRef<HTMLFormElement>(null)
  const feld = useRef<HTMLInputElement>(null)
  const plus = useRef<HTMLButtonElement>(null)
  const zu = (): void => { if (!laeuft) projektFensterZu() }
  useLayer((t) => !!kasten.current?.contains(t), zu, { modal: true })
  useReturnFocus(true)
  useEffect(() => {
    feld.current?.focus({ preventScroll: true })
    // Orte fuer einen neuen Ordner: dort, wo die bisherigen Projekte liegen
    void foldersApi()?.recent().then((l) => {
      const o: string[] = []
      for (const p of [...ordnerStand().projekte.map((x) => x.path), ...l.map((x) => x.path)]) { const e = ortVon(p); if (!o.some((x) => gleich(x, e))) o.push(e) }
      setOrte(o.slice(0, 5))
      setOrt((x) => x || o[0] || '')
    }).catch(() => undefined)
  }, [])

  const rein = async (paths: string[]): Promise<void> => {
    const st = await foldersApi()?.check(paths).catch(() => undefined)
    const bad = st?.find((s) => !s.ok)
    if (bad) toast(`„${bad.name}“ geht nicht: ${bad.reason}`, 'error')
    const good = (st ?? paths.map((path) => ({ path, ok: true }))).filter((s) => s.ok).map((s) => s.path)
    setListe((l) => { const n = [...l]; for (const path of good) if (!n.some((w) => gleich(w.path, path))) n.push({ path, access: n.length ? 'lesen' : 'aendern' }); return n })
    if (!selbst && good[0] && !liste.length) setName(nameVon(good[0]))
  }
  const neuerOrdner = async (): Promise<void> => {
    let wo = ort
    if (!wo) {
      const l = await foldersApi()?.pick({ multi: false, title: 'Wo soll der neue Ordner entstehen?' }).catch(() => undefined)
      if (!l?.[0]) return
      wo = unter(l[0], '')
      setOrt(wo)
      setOrte([wo])
    }
    setListe((l) => [{ path: unter(wo, ordnerAus(name)), access: 'aendern', neu: true }, ...l])
    feld.current?.focus()
  }
  const tippt = (v: string): void => {
    setName(v)
    setSelbst(!!v.trim())
    setListe((l) => l.map((w) => (w.neu ? { ...w, path: unter(ortVon(w.path), ordnerAus(v)) } : w)))
  }
  const setzeOrt = (o: string): void => { setOrt(o); if (!orte.some((x) => gleich(x, o))) setOrte([...orte, o]); setListe((l) => l.map((w) => (w.neu ? { ...w, path: unter(o, nameVon(w.path)) } : w))) }
  const aendere = (i: number, access: ProjectFolder['access']): void => setListe((l) => l.map((w, k) => (k === i ? { ...w, access } : w)))
  const geht = !!name.trim() && liste.length > 0 && !laeuft
  const fehlt = name.trim() && !liste.length ? 'Es fehlt noch ein Ordner.' : !name.trim() && liste.length ? 'Es fehlt noch der Name.' : ''
  /** Klick neben das Fenster: nur zu, solange nichts verloren geht. */
  const daneben = (): void => { if (name === anfang.name && JSON.stringify(liste) === anfang.liste) zu() }
  const fertig = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!geht) return
    setLaeuft(true)
    setFehler('')
    try {
      await projektSpeichern({ ...(project ? { path: project } : {}), name: name.trim(), folders: liste.map((w, i) => ({ path: w.path, access: i ? w.access : 'aendern', ...(w.neu ? { create: true } : {}) })) }, danach)
      projektFensterZu()
    } catch (err) { setFehler(errText(err)); setLaeuft(false) }
  }
  const fang = (e: React.KeyboardEvent): void => {
    if (e.key !== 'Tab') return
    const l = [...(kasten.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? [])].filter((x) => x.offsetParent !== null)
    const first = l[0]
    const last = l[l.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
  }
  const titel = alt ? `Projekt ${alt.name}` : 'Neues Projekt'
  return (
    <Portal>
      <div className="overlay dlgw" onMouseDown={(e) => { if (e.target === e.currentTarget) daneben() }}>
        <form ref={kasten} className="dlg" role="dialog" aria-modal="true" aria-label={titel} onSubmit={(e) => void fertig(e)} onKeyDown={fang}>
          <div className="dk"><h3>{titel}</h3><button type="button" className="icon-btn" aria-label="Schließen" title="Schließen (Esc)" onClick={zu}><Icon name="x" /></button></div>
          <div className="dl2">Name</div>
          <label className="nf"><OrdnerSymbol offen={liste.length > 0} />
            <input ref={feld} value={name} placeholder="Zum Beispiel wetter-app" aria-label="Name" autoComplete="off" spellCheck={false} maxLength={80} title="So heißt das Projekt in Forge. Ein neu angelegter Ordner bekommt denselben Namen." onChange={(e) => tippt(e.target.value)} />
          </label>
          <div className="dl2">Ordner</div>
          <div className={`db${liste.length ? '' : ' leer0'}${zieht ? ' drop' : ''}`}
            onDragOver={(e) => { if (e.dataTransfer.types.includes(ZIEH_DATEI)) return; e.preventDefault(); e.stopPropagation(); setZieht(true) }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setZieht(false) }}
            onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setZieht(false); const l = gezogeneOrdner(e.dataTransfer); if (l.length) void rein(l); else toast('Hier kommen nur Ordner hinein.', 'info') }}>
            {!liste.length ? (
              <>
                <div className="dt">Wo soll Forge bauen?</div>
                <div className="da">
                  <button ref={plus} type="button" className="btn" onClick={() => setWahl(true)}><Icon name="folderPlus" size={15} />Ordner hinzufügen</button>
                  <button type="button" className="btn" onClick={() => void neuerOrdner()}><Icon name="plus" size={15} />Neuen Ordner anlegen</button>
                </div>
                <div className="dim">Oder Ordner aus dem Explorer hierher ziehen. Mehrere sind möglich.</div>
              </>
            ) : (
              <>
                {liste.map((w, i) => (
                  <div className="dz" key={w.neu ? 'neu' : w.path}>
                    <OrdnerSymbol offen size={17} />
                    <span className="nm"><span>{nameVon(w.path)}</span><span className="sub mono" title={w.path}>{w.path}{w.neu && <span className="neu1"> · neu</span>}</span></span>
                    <RolleKnopf w={w} erster={i === 0} orte={orte} setzeOrt={setzeOrt} setze={(a) => aendere(i, a)} hierBauen={() => setListe((l) => [{ ...w, access: 'aendern' }, ...l.filter((x) => x !== w)])} />
                    <button type="button" className="icon-btn" aria-label={`${nameVon(w.path)} entfernen`} title="Aus der Liste nehmen (der Ordner selbst bleibt)" onClick={() => setListe((l) => l.filter((x) => x !== w).map((x, k) => (k ? x : { ...x, access: 'aendern' })))}><Icon name="x" /></button>
                  </div>
                ))}
                <div className="da"><button ref={plus} type="button" className="fp" onClick={() => setWahl(true)}><Icon name="folderPlus" size={15} />Weiteren Ordner hinzufügen</button></div>
              </>
            )}
          </div>
          {fehler && <div className="err df-fehler" role="alert">{fehler}</div>}
          <div className="df">
            <span className="dim">{fehlt || 'Zusätzliche Ordner kosten keine Token.'}</span>
            <button type="button" className="btn" onClick={zu}>Abbrechen</button>
            <button type="submit" className="btn voll" disabled={!geht} title={fehlt || undefined}>{alt ? 'Fertig' : 'Projekt anlegen'}</button>
          </div>
          {wahl && <OrdnerWahl anchor={plus} placement="bottom-start" da={liste.map((w) => w.path)} onClose={() => setWahl(false)} onOk={(l) => void rein(l)} />}
        </form>
      </div>
    </Portal>
  )
}
