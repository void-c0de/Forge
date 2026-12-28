// Mock fuer Projektordner, Dateibaum und Datei-Ansicht (Browser ohne Electron): dieselben erfundenen Projekte wie in docs/design/entwurf.html.
// Gleiche Regeln wie der Hauptprozess (main/ordner.ts, main/dateibaum.ts), nur im Speicher.
import type { ProjectFolder, ProjectInfo, Session } from '../../../core/types'
import type { ChatFolders, FolderAction, FolderScope, FoldersApi, TreeApi, TreeEntry } from '../../../core/ordner-types'
import { mitNamen, ordnerName, ordnerNeuigkeiten, ordnerStand } from '../../../core/ordner-namen'
import { chatPlace } from '../../../core/project-root'
import { pathStyleKey } from '../../../core/platform'
import daten from './mockOrdner.json'
import { stelleVon, vollPfad, zeigePfad } from '../lib/baum'

const DATEN: Record<string, Record<string, string>> = daten
const ORT = 'C:\\Projekte\\'
const ZULETZT = [`${ORT}design-system`, `${ORT}wetter-server`, `${ORT}wetter-app`, `${ORT}notizen`, 'D:\\Vorlagen', 'D:\\Dokumente\\Rechnungen']
const gleich = (a: string, b: string): boolean => pathStyleKey(a) === pathStyleKey(b)

export function mockOrdner(o: { projects: string[]; names: () => Record<string, string>; benenne: (path: string, name: string) => void; session: (id: string) => Session | undefined }): { folders: FoldersApi; tree: TreeApi; fuege: (sessionId: string, f: ProjectFolder) => void } {
  const weitere = new Map<string, ProjectFolder[]>()
  const hoerer = new Set<() => void>()
  const melde = (): void => hoerer.forEach((f) => f())
  const key = (p: string): string => [...weitere.keys()].find((k) => gleich(k, p)) ?? p
  const roh = (p: string): ProjectFolder[] => [{ path: p, access: 'aendern' }, ...(weitere.get(key(p)) ?? [])]
  const info = (p: string): ProjectInfo => ({ path: p, name: Object.entries(o.names()).find(([k]) => gleich(k, p))?.[1] || ordnerName(p), folders: mitNamen(roh(p)) })
  const bekannt = new Map<string, string>() // was das Modell weiss: der Stand beim ersten Ansehen eines Chats, der schon Nachrichten hat
  const chat = (id: string): ChatFolders => {
    const s = o.session(id)
    if (!s) throw new Error('Sitzung nicht gefunden')
    const at = chatPlace(s, o.projects)
    const rest = at.kind === 'project' ? roh(at.cwd) : s.folders ?? []
    const folders = mitNamen([{ path: s.cwd, access: 'aendern' }, ...rest.filter((f) => !gleich(f.path, s.cwd))])
    const jetzt = ordnerStand(folders)
    if (s.messages.length && !bekannt.has(id)) bekannt.set(id, jetzt)
    const liste = ordnerNeuigkeiten(bekannt.get(id) ?? jetzt, jetzt)
    const neu = liste.length ? { neu: liste } : {}
    return at.kind === 'project' ? { project: at.cwd, name: info(at.cwd).name, folders, ...neu } : { project: null, name: '', folders, ...neu }
  }
  const von = (scope: FolderScope): ProjectInfo['folders'] => ('sessionId' in scope ? chat(scope.sessionId).folders : 'project' in scope ? info(scope.project).folders : mitNamen(scope.folders))
  const dateien = (path: string): Record<string, string> => DATEN[ordnerName(path)] ?? {}
  const speichere = (path: string | undefined, name: string, folders: ProjectFolder[]): ProjectInfo => {
    const main = folders[0]!.path
    if (path && !gleich(path, main)) { weitere.delete(key(path)); const i = o.projects.findIndex((p) => gleich(p, path)); if (i >= 0) o.projects.splice(i, 1, main) }
    else if (!o.projects.some((p) => gleich(p, main))) o.projects.unshift(main)
    weitere.set(key(main), folders.slice(1).map((f) => ({ path: f.path, access: f.access })))
    o.benenne(main, name === ordnerName(main) ? '' : name)
    melde()
    return info(main)
  }
  const aendere = (where: { sessionId: string } | { project: string }, a: FolderAction): { before: ProjectFolder[]; added: string[] } => {
    const s = 'sessionId' in where ? o.session(where.sessionId) : undefined
    const at = s ? chatPlace(s, o.projects) : { kind: 'project' as const, cwd: (where as { project: string }).project }
    const before: ProjectFolder[] = at.kind === 'project' ? roh(at.cwd) : [{ path: s!.cwd, access: 'aendern' }, ...(s!.folders ?? [])]
    let next = before.map((f) => ({ ...f }))
    const added: string[] = []
    if (a.op === 'add') for (const f of a.folders) { if (!next.some((x) => gleich(x.path, f.path))) { next.push({ path: f.path, access: f.access ?? (s?.noFolder && next.length === 1 ? 'aendern' : 'lesen') }); added.push(f.path) } }
    else if (a.op === 'remove') next = next.filter((f) => !gleich(f.path, a.path))
    else if (a.op === 'access') next = next.map((f) => (gleich(f.path, a.path) ? { ...f, access: a.access } : f))
    else if (a.op === 'main') { const h = next.find((f) => gleich(f.path, a.path))!; next = [{ ...h, access: 'aendern' }, ...next.filter((f) => f !== h)] } else next = a.folders
    if (at.kind === 'project') speichere(at.cwd, info(at.cwd).name, next)
    else { s!.folders = next.slice(1); melde() }
    return { before, added }
  }
  const ebene = (path: string, dir: string): TreeEntry[] => {
    const vor = dir ? `${dir}/` : ''
    const dirs = new Set<string>()
    const files: string[] = []
    for (const f of Object.keys(dateien(path))) { if (!f.startsWith(vor)) continue; const r = f.slice(vor.length).split('/'); if (r.length > 1) dirs.add(r[0]!); else files.push(r[0]!) }
    return [...[...dirs].sort().map((name) => ({ name, dir: true })), ...files.sort((a, b) => a.localeCompare(b, 'de', { sensitivity: 'base' })).map((name) => ({ name, dir: false }))]
  }
  return {
    fuege: (sessionId, f) => { aendere({ sessionId }, { op: 'add', folders: [f] }) },
    folders: {
      async projects() { return o.projects.map(info) },
      async get(w) { if ('sessionId' in w) return chat(w.sessionId); const p = info(w.project); return { project: p.path, name: p.name, folders: p.folders } },
      async saveProject(p) { return speichere(p.path, p.name, p.folders) },
      async change({ where, action }) { return aendere(where, action) },
      async check(paths) { return paths.map((path) => { const reason = /^[A-Za-z]:[\\/]?$/.test(path) ? 'Ein ganzes Laufwerk geht nicht – wähle den Ordner darin, um den es geht.' : /^C:\\Windows/i.test(path) ? 'Das ist ein Ordner des Betriebssystems – dort schaut Forge nicht hinein.' : ''; return { path, name: ordnerName(path), ok: !reason, ...(reason ? { reason } : {}) } }) },
      async recent() { return ZULETZT.map((path) => ({ name: ordnerName(path), path })) },
      async pick() { const p = window.prompt('Ordner (Mock):', `${ORT}wetter-server`); return p ? [p] : [] },
      async reveal() { console.info('[mock] im Explorer zeigen') },
      onChanged(cb) { hoerer.add(cb); return () => hoerer.delete(cb) }
    },
    tree: {
      async list({ scope, folder, dir }) { const e = ebene(von(scope)[folder]!.path, dir); return { entries: e, total: e.length } },
      async search({ scope, query }) { const q = query.toLowerCase(); return { hits: von(scope).flatMap((f, folder) => Object.keys(dateien(f.path)).sort().filter((p) => p.toLowerCase().includes(q)).map((path) => ({ folder, path }))), more: false } },
      async view({ scope, path }) {
        const fs = von(scope)
        const z = stelleVon(fs, path)
        const f = z && fs[z.i]
        const text = f ? dateien(f.path)[z.rel] : undefined
        if (!f || !z) return { path, abs: path, kind: 'nein', size: 0, reason: 'Die Datei liegt außerhalb der Ordner.' }
        const base = { path: zeigePfad(f, z.rel), abs: vollPfad(f, z.rel) }
        return text === undefined ? { ...base, kind: 'weg', size: 0 } : { ...base, kind: 'text', size: text.length, text, language: '' }
      },
      async watch() { /* im Mock aendert sich nichts von aussen */ },
      onChanged() { return () => undefined }
    }
  }
}
