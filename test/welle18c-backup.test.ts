// Welle 18 C Punkt 12 (Main, data-backup.ts): Datensicherung - Export ohne Token, Vorschau, Import Zusammenfuehren/Ersetzen,
// Sicherung vor dem Import, Schutz gegen ../ und absolute Pfade, automatische Staende (hoechstens 5). Alles mit erfundenen Daten in
// Temp-Ordnern (Regel 5a: keine echten Chats/Wissen).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ZipReader, ZipWriter, crc32 } from '../src/main/zip'
import { autoBackupDue, backupFileName, collectBackupFiles, exportBackup, importBackup, listBackups, previewBackup, rotateBackups, stripSecrets } from '../src/main/data-backup'
import { BACKUP_AUTO_INTERVAL_MS, BACKUP_MANIFEST } from '../src/core/types'

let root = ''
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'forge-w18c-backup-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const APP = { version: '0.1.0', build: 7, commit: 'erfunden' }
const w = (base: string, rel: string, content: unknown): void => {
  const p = join(base, ...rel.split('/'))
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
}
const r = (base: string, rel: string): string => readFileSync(join(base, ...rel.split('/')), 'utf8')
const rj = (base: string, rel: string): any => JSON.parse(r(base, rel)) // eslint-disable-line @typescript-eslint/no-explicit-any
const point = (id: string, title: string, updatedAt: number, tags: string[] = []) => ({ id, title, body: `${title} – erfundener Inhalt`, tags, links: [], project: null, createdAt: 1, updatedAt, uses: 0 })
const session = (id: string, text: string) => ({ id, title: `Erfunden ${id}`, cwd: '/tmp/erfunden-projekt', mode: 'auto', model: 'm', createdAt: 1, updatedAt: 1, messages: [{ role: 'user', content: text, createdAt: 1 }], stats: null })

/** Erfundener Datenordner mit allem, was gesichert wird - und mit Dingen, die NICHT in die Sicherung gehoeren. */
function sourceDir(): string {
  const d = join(root, 'quelle')
  w(d, 'settings.json', {
    model: { baseUrl: 'http://127.0.0.1:8080', apiKey: 'GEHEIM-KEY-erfunden', model: 'Qwen3.8-27B-lokal' },
    remote: { enabled: true, port: 7420, token: 'GEHEIM-REMOTE-erfunden', lanOnly: true },
    web: { searxngUrl: 'http://127.0.0.1:8888', githubToken: 'GEHEIM-GH-erfunden' },
    agent: { commandRules: [{ id: 'r1', cwd: '/tmp/erfunden-projekt', pattern: 'npm test', createdAt: 1 }] },
    data: { pathMap: [{ windows: 'D:\\', linux: '/mnt/quelle' }], perOs: {} },
    backup: { auto: true }
  })
  w(d, 'sessions/s-a.json', session('s-a', 'Erfundene Aufgabe A aus der Sicherung'))
  w(d, 'sessions/s-b.json', session('s-b', 'Erfundene Aufgabe B'))
  w(d, 'sessions/s-c.json.4711.1.tmp', 'halbe Datei')
  w(d, 'memory/index.json', { version: 1, points: [point('aaaa1111', 'Erfundene Regel A', 200, ['quelle']), point('bbbb2222', 'Erfundene Regel B', 100)] })
  w(d, 'memory/aaaa1111.md', '# Erfundene Regel A')
  w(d, 'memory/bbbb2222.md', '# Erfundene Regel B')
  w(d, 'skills/Mein Skill/SKILL.md', '# Erfundener Skill')
  w(d, 'projects.json', ['/tmp/erfunden-projekt'])
  w(d, 'learned-files.json', { files: { '/tmp/erfunden.md': { hash: 'x', learnedAt: 1, points: 1 } } })
  w(d, 'templates.json', [{ id: 't1', name: 'Erfundene Vorlage', text: 'Prüfe {datei}' }])
  w(d, 'hook-approvals.json', [{ cwd: '/tmp/erfunden-projekt', hash: 'h1', decision: 'approved', decidedAt: 1, hooks: {} }])
  w(d, 'verify-prompts.json', { '/tmp/erfunden-projekt': 'never' })
  w(d, 'FORGE.md', '# Globale Regeln (erfunden)')
  // gehoert NICHT in die Sicherung
  w(d, 'update-token.json', { v: 1, mode: 'plain', data: Buffer.from('GEHEIM-UPDATE-erfunden').toString('base64') })
  w(d, 'knowledge/quelle1.json', { erfunden: true })
  w(d, 'workspace/2026-10-18/notiz.txt', 'erfunden')
  w(d, 'backups/lauf-1/index.json', {})
  w(d, 'logs/llama-swap.log', 'erfunden')
  w(d, 'llama-swap.pid', '{"pid":1}')
  w(d, 'forge.lock', '{"host":"x"}')
  w(d, 'engine-info.json', {})
  w(d, 'datensicherung/forge-sicherung-auto-20260101-000000.zip', 'alt')
  return d
}

function exportFrom(d: string, name = 'sicherung.zip'): string {
  const out = join(root, name)
  exportBackup({ dataDir: d, out, app: APP, platform: 'linux', host: 'erfunden-pc' })
  return out
}

/** Alle Eintraege eines Archivs als Text (fuer die Suche nach Geheimnissen). */
function zipTexts(file: string): Map<string, string> {
  const z = ZipReader.open(file)
  try {
    return new Map(z.entries.map((e) => [e.name, z.read(e).toString('utf8')]))
  } finally {
    z.close()
  }
}

/** Roh-ZIP mit beliebigen Namen (fuer boese Archive). */
function rawZip(entries: { name: string; data: string }[]): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let pos = 0
  for (const e of entries) {
    const data = Buffer.from(e.data)
    const name = Buffer.from(e.name)
    const l = Buffer.alloc(30)
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x0800, 6); l.writeUInt32LE(crc32(data), 14); l.writeUInt32LE(data.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(name.length, 26)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt32LE(crc32(data), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(pos, 42)
    parts.push(l, name, data)
    central.push(c, name)
    pos += 30 + name.length + data.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(pos, 16)
  return Buffer.concat([...parts, cd, end])
}
const manifest = JSON.stringify({ format: 'forge-datensicherung', version: 1, createdAt: 1, app: APP, platform: 'linux', host: 'x', auto: false, counts: {} })

describe('Export', () => {
  it('genau die Daten der Sicherung, Beschreibung zuerst, keine Token/Schluessel, keine Laufzeit- und Systemdateien', () => {
    const src = sourceDir()
    const out = join(root, 'sicherung.zip')
    const res = exportBackup({ dataDir: src, out, app: APP, platform: 'linux', host: 'erfunden-pc', now: new Date(2026, 9, 18, 12, 0, 0) })
    const texts = zipTexts(out)
    expect([...texts.keys()]).toEqual([
      BACKUP_MANIFEST, 'settings.json', 'projects.json', 'learned-files.json', 'templates.json', 'hook-approvals.json', 'verify-prompts.json', 'FORGE.md',
      'sessions/s-a.json', 'sessions/s-b.json', 'memory/aaaa1111.md', 'memory/bbbb2222.md', 'memory/index.json', 'skills/Mein Skill/SKILL.md'
    ])
    for (const [name, text] of texts) expect(text, name).not.toMatch(/GEHEIM/)
    const s = JSON.parse(texts.get('settings.json')!)
    expect(s.remote).toEqual({ enabled: true, port: 7420, lanOnly: true }) // ohne token
    expect(s.model.apiKey).toBeUndefined()
    expect(s.web.githubToken).toBeUndefined()
    expect(s.agent.commandRules).toHaveLength(1) // Freigaben sind dabei
    const m = JSON.parse(texts.get(BACKUP_MANIFEST)!)
    expect(m).toMatchObject({ format: 'forge-datensicherung', version: 1, app: APP, platform: 'linux', host: 'erfunden-pc', auto: false })
    expect(m.counts).toEqual({ sessions: 2, projects: 1, memory: 2, learnedFiles: 1, skills: 1, templates: 1, commandRules: 1, hookApprovals: 1, settings: true, globalRules: true })
    expect(res.counts).toEqual(m.counts)
    expect(res.message).toMatch(/2 Chats, 2 Wissenspunkte/)
    expect(readdirSync(root).filter((f) => f.endsWith('.tmp'))).toEqual([]) // keine halbe Datei
    expect(stripSecrets({ remote: { token: 'x', port: 1 }, model: { apiKey: 'y' }, web: { githubToken: 'z' } })).toEqual({ remote: { port: 1 }, model: {}, web: {} })
  })

  it('kaputte settings.json wird nie roh gesichert; Links und ungueltige Namen werden uebersprungen', () => {
    const d = join(root, 'kaputt')
    w(d, 'settings.json', '{ "remote": { "token": "GEHEIM-REMOTE-erfunden" ') // kein gueltiges JSON
    w(d, 'sessions/s-1.json', session('s-1', 'Erfunden'))
    const skipped: string[] = []
    expect(collectBackupFiles(d, skipped).map((f) => f.rel)).toEqual(['settings.json', 'sessions/s-1.json'])
    const out = join(root, 'k.zip')
    const res = exportBackup({ dataDir: d, out, app: APP, platform: 'linux', host: 'x' })
    const texts = zipTexts(out)
    expect(texts.has('settings.json')).toBe(false)
    expect([...texts.values()].some((t) => t.includes('GEHEIM'))).toBe(false)
    expect(res.message).toMatch(/settings\.json/)
  })
})

describe('Vorschau', () => {
  it('Zaehlungen aus dem tatsaechlichen Inhalt, schon vorhandene Chats, Hinweis bei anderem System', () => {
    const out = exportFrom(sourceDir())
    const target = join(root, 'ziel')
    w(target, 'sessions/s-a.json', session('s-a', 'lokale Fassung'))
    w(target, 'sessions/s-z.json', session('s-z', 'nur lokal'))
    const p = previewBackup(out, target)
    expect(p.counts.sessions).toBe(2)
    expect(p.localSessions).toBe(2)
    expect(p.sameSessions).toBe(1)
    expect(p.manifest.host).toBe('erfunden-pc')
    expect(p.size).toBeGreaterThan(0)
    expect(p.name).toBe('sicherung.zip')
    if (process.platform !== 'linux') expect(p.warnings.join(' ')).toMatch(/Linux/)
  })

  it('keine Forge-Sicherung, neuere Version, unbekannte Eintraege', () => {
    const plain = join(root, 'fremd.zip')
    const zw = new ZipWriter(plain)
    zw.add('irgendwas.txt', Buffer.from('erfunden'))
    zw.finish()
    expect(() => previewBackup(plain, root)).toThrow(/keine Forge-Datensicherung/)
    const newer = join(root, 'neu.zip')
    writeFileSync(newer, rawZip([{ name: BACKUP_MANIFEST, data: manifest.replace('"version":1', '"version":99') }]))
    expect(() => previewBackup(newer, root)).toThrow(/neueren Forge-Version/)
    const extra = join(root, 'extra.zip')
    writeFileSync(extra, rawZip([{ name: BACKUP_MANIFEST, data: manifest }, { name: 'update-token.json', data: '{"geheim":1}' }, { name: 'logs/a.log', data: 'x' }, { name: 'sessions/s-1.json', data: JSON.stringify(session('s-1', 'x')) }]))
    const p = previewBackup(extra, join(root, 'leer'))
    expect(p.counts.sessions).toBe(1)
    expect(p.warnings.join(' ')).toMatch(/2 unbekannte Einträge/)
  })
})

describe('Import', () => {
  function targetDir(): string {
    const t = join(root, 'ziel')
    w(t, 'settings.json', {
      model: { baseUrl: 'http://127.0.0.1:8080', apiKey: 'LOKAL-KEY', model: 'lokal-modell' },
      remote: { enabled: true, port: 7421, token: 'LOKAL-REMOTE', lanOnly: true },
      web: { searxngUrl: 'http://127.0.0.1:8888', githubToken: 'LOKAL-GH' },
      agent: { commandRules: [{ id: 'l1', cwd: '/tmp/lokal', pattern: 'make', createdAt: 2 }] },
      data: { pathMap: [{ windows: 'E:\\', linux: '/mnt/lokal' }], perOs: { linux: { 'server.exePath': '/opt/lokal/llama-swap' } } }
    })
    w(t, 'sessions/s-a.json', session('s-a', 'lokale Fassung von A'))
    w(t, 'sessions/s-z.json', session('s-z', 'nur lokal'))
    w(t, 'memory/index.json', { version: 1, points: [point('aaaa1111', 'Erfundene Regel A', 100, ['lokal']), point('cccc3333', 'Nur lokal', 50)] })
    w(t, 'memory/aaaa1111.md', '# lokal A')
    w(t, 'memory/cccc3333.md', '# nur lokal')
    w(t, 'skills/Lokaler Skill/SKILL.md', '# lokal')
    w(t, 'projects.json', ['/tmp/lokal'])
    w(t, 'templates.json', [{ id: 't0', name: 'Lokale Vorlage', text: 'x' }, { id: 't1', name: 'Gleiche ID lokal', text: 'lokal' }])
    w(t, 'hook-approvals.json', [{ cwd: '/tmp/lokal', hash: 'h0', decision: 'denied', decidedAt: 2, hooks: {} }])
    w(t, 'FORGE.md', '# Lokale globale Regeln')
    return t
  }

  it('Zusammenfuehren: nichts geht verloren, lokale Fassungen und Einstellungen bleiben, Freigaben/Vorlagen werden vereinigt', () => {
    const out = exportFrom(sourceDir())
    const t = targetDir()
    const calls: number[] = []
    const res = importBackup({ file: out, dataDir: t, mode: 'merge', tmpDir: root, safetyBackup: () => { calls.push(readdirSync(join(t, 'sessions')).length); return join(t, 'datensicherung', 'vor-import.zip') } })
    expect(calls).toEqual([2]) // vor jeder Aenderung gesichert
    expect(res).toMatchObject({ ok: true, mode: 'merge', restartNeeded: true, sessions: 1, safetyBackup: join(t, 'datensicherung', 'vor-import.zip') })
    expect(readdirSync(join(t, 'sessions')).sort()).toEqual(['s-a.json', 's-b.json', 's-z.json'])
    expect(rj(t, 'sessions/s-a.json').messages[0].content).toBe('lokale Fassung von A') // vorhandene Chats bleiben unveraendert
    const idx = rj(t, 'memory/index.json').points as { id: string; tags: string[]; updatedAt: number }[]
    expect(idx.map((p) => p.id).sort()).toEqual(['aaaa1111', 'bbbb2222', 'cccc3333'])
    const a = idx.find((p) => p.id === 'aaaa1111')!
    expect(a.updatedAt).toBe(200) // neuerer Stand gewinnt
    expect(a.tags.sort()).toEqual(['lokal', 'quelle'])
    expect(existsSync(join(t, 'skills', 'Mein Skill', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(t, 'skills', 'Lokaler Skill', 'SKILL.md'))).toBe(true)
    expect(rj(t, 'projects.json')).toEqual(['/tmp/lokal', '/tmp/erfunden-projekt'])
    expect(r(t, 'FORGE.md')).toBe('# Lokale globale Regeln') // lokale Regeln bleiben
    expect(rj(t, 'learned-files.json').files['/tmp/erfunden.md']).toBeTruthy()
    const tpl = rj(t, 'templates.json') as { id: string; text: string }[]
    expect(tpl.map((x) => x.id)).toEqual(['t0', 't1'])
    expect(tpl[1].text).toBe('lokal') // gleiche ID: lokal gewinnt
    expect((rj(t, 'hook-approvals.json') as { hash: string }[]).map((x) => x.hash)).toEqual(['h0', 'h1'])
    expect(rj(t, 'verify-prompts.json')).toEqual({ '/tmp/erfunden-projekt': 'never' })
    const s = rj(t, 'settings.json')
    expect(s.model).toMatchObject({ apiKey: 'LOKAL-KEY', model: 'lokal-modell' })
    expect(s.remote).toEqual({ enabled: true, port: 7421, token: 'LOKAL-REMOTE', lanOnly: true })
    expect(s.web.githubToken).toBe('LOKAL-GH')
    expect(s.data.perOs.linux['server.exePath']).toBe('/opt/lokal/llama-swap') // keine fremden Programmpfade
    expect((s.agent.commandRules as { pattern: string }[]).map((x) => x.pattern)).toEqual(['make', 'npm test'])
    expect(readdirSync(root).filter((f) => f.startsWith('forge-import-'))).toEqual([]) // Zwischenordner aufgeraeumt
  })

  it('Ersetzen: Stand der Sicherung, aber Token, Kopplung und Datenordner-Zuordnung von hier', () => {
    const out = exportFrom(sourceDir())
    const t = targetDir()
    let called = 0
    const res = importBackup({ file: out, dataDir: t, mode: 'replace', tmpDir: root, safetyBackup: () => { called++; expect(existsSync(join(t, 'sessions', 's-z.json'))).toBe(true); return 'sicherung-vorher.zip' } })
    expect(called).toBe(1)
    expect(res).toMatchObject({ ok: true, mode: 'replace', sessions: 2, memory: 2, safetyBackup: 'sicherung-vorher.zip' })
    expect(readdirSync(join(t, 'sessions')).sort()).toEqual(['s-a.json', 's-b.json'])
    expect(rj(t, 'sessions/s-a.json').messages[0].content).toBe('Erfundene Aufgabe A aus der Sicherung')
    expect(readdirSync(join(t, 'memory')).sort()).toEqual(['aaaa1111.md', 'bbbb2222.md', 'index.json'])
    expect(readdirSync(join(t, 'skills'))).toEqual(['Mein Skill'])
    expect(r(t, 'FORGE.md')).toBe('# Globale Regeln (erfunden)')
    expect(rj(t, 'templates.json')).toEqual([{ id: 't1', name: 'Erfundene Vorlage', text: 'Prüfe {datei}' }])
    expect(rj(t, 'projects.json')).toEqual(['/tmp/erfunden-projekt'])
    const s = rj(t, 'settings.json')
    expect(s.model).toMatchObject({ apiKey: 'LOKAL-KEY', model: 'Qwen3.8-27B-lokal' }) // Einstellungen aus der Sicherung, Schluessel von hier
    expect(s.remote).toEqual({ enabled: true, port: 7421, token: 'LOKAL-REMOTE', lanOnly: true })
    expect(s.web).toMatchObject({ githubToken: 'LOKAL-GH', searxngUrl: 'http://127.0.0.1:8888' })
    expect(s.data.pathMap).toEqual([{ windows: 'E:\\', linux: '/mnt/lokal' }])
    expect(s.backup).toEqual({ auto: true })
    expect(readdirSync(t).filter((f) => f.startsWith('.'))).toEqual([]) // keine .neu-/.alt-Reste
  })

  it('Ersetzen ohne lokale Einstellungen: nie ein Token aus der Datei, Fernzugriff ohne Token aus', () => {
    const z = join(root, 'mit-token.zip')
    writeFileSync(z, rawZip([{ name: BACKUP_MANIFEST, data: manifest }, { name: 'settings.json', data: JSON.stringify({ remote: { enabled: true, port: 7420, token: 'GEHEIM-REMOTE-erfunden', lanOnly: true }, model: { apiKey: 'GEHEIM-KEY-erfunden' } }) }]))
    const t1 = join(root, 'leer1')
    mkdirSync(t1)
    importBackup({ file: z, dataDir: t1, mode: 'replace', tmpDir: root })
    expect(r(t1, 'settings.json')).not.toMatch(/GEHEIM/)
    expect(rj(t1, 'settings.json').remote.enabled).toBe(false)
    const t2 = join(root, 'leer2')
    mkdirSync(t2)
    importBackup({ file: z, dataDir: t2, mode: 'merge', tmpDir: root })
    expect(r(t2, 'settings.json')).not.toMatch(/GEHEIM/)
    expect(rj(t2, 'settings.json').remote.enabled).toBe(false)
  })

  it.each([
    ['../boese.txt'], ['sessions/../../boese.txt'], ['/tmp/forge-w18c-boese-absolut.txt'], ['C:\\boese.txt'], ['sessions\\..\\..\\boese.txt']
  ])('Archiv mit %j: abgelehnt, vorher nichts gesichert, nichts geaendert, nichts ausserhalb geschrieben', (bad) => {
    const t = targetDir()
    const before = readdirSync(join(t, 'sessions')).sort()
    const z = join(root, 'boese.zip')
    writeFileSync(z, rawZip([{ name: BACKUP_MANIFEST, data: manifest }, { name: 'sessions/s-neu.json', data: '{}' }, { name: bad, data: 'boese' }]))
    let called = false
    expect(() => importBackup({ file: z, dataDir: t, mode: 'replace', tmpDir: root, safetyBackup: () => { called = true; return null } })).toThrow(/Unsicherer Pfad/)
    expect(called).toBe(false)
    expect(readdirSync(join(t, 'sessions')).sort()).toEqual(before)
    expect(existsSync(join(root, 'boese.txt'))).toBe(false)
    expect(existsSync(join(t, '..', 'boese.txt'))).toBe(false)
    expect(existsSync('/tmp/forge-w18c-boese-absolut.txt')).toBe(false)
    expect(readdirSync(root).filter((f) => f.startsWith('forge-import-'))).toEqual([])
  })

  it('Sicherung vor dem Import scheitert -> Import abgebrochen, nichts geaendert', () => {
    const out = exportFrom(sourceDir())
    const t = targetDir()
    expect(() => importBackup({ file: out, dataDir: t, mode: 'replace', tmpDir: root, safetyBackup: () => { throw new Error('Platte voll (erfunden)') } })).toThrow(/Platte voll/)
    expect(readdirSync(join(t, 'sessions')).sort()).toEqual(['s-a.json', 's-z.json'])
    expect(rj(t, 'settings.json').model.model).toBe('lokal-modell')
  })

  it('unbekannte Eintraege (z. B. update-token.json) werden nie entpackt', () => {
    const z = join(root, 'extra.zip')
    writeFileSync(z, rawZip([{ name: BACKUP_MANIFEST, data: manifest }, { name: 'update-token.json', data: '{"v":1}' }, { name: 'logs/x.log', data: 'x' }, { name: 'sessions/s-n.json', data: JSON.stringify(session('s-n', 'neu')) }]))
    const t = join(root, 'leer')
    mkdirSync(t)
    importBackup({ file: z, dataDir: t, mode: 'merge', tmpDir: root })
    expect(existsSync(join(t, 'update-token.json'))).toBe(false)
    expect(existsSync(join(t, 'logs'))).toBe(false)
    expect(existsSync(join(t, 'sessions', 's-n.json'))).toBe(true)
  })
})

describe('Automatische Sicherungen', () => {
  it('Namen, Liste (neueste zuerst), hoechstens 5 je Art, faellig nach einer Woche', () => {
    const d = join(root, 'datensicherung')
    mkdirSync(d)
    for (let i = 1; i <= 7; i++) writeFileSync(join(d, backupFileName('auto', new Date(2026, 8, i, 10, 0, 0))), 'x')
    writeFileSync(join(d, backupFileName('vor-import', new Date(2026, 8, 3, 9, 0, 0))), 'x')
    writeFileSync(join(d, 'eigene-datei.zip'), 'x') // fremde Dateien bleiben
    expect(backupFileName('auto', new Date(2026, 8, 1, 10, 0, 5))).toBe('forge-sicherung-auto-20260901-100005.zip')
    const all = listBackups(d)
    expect(all).toHaveLength(8)
    expect(all[0].name).toBe('forge-sicherung-auto-20260907-100000.zip')
    const removed = rotateBackups(d)
    expect(removed).toHaveLength(2)
    const left = listBackups(d)
    expect(left.filter((f) => f.kind === 'auto').map((f) => f.name.slice(21, 29))).toEqual(['20260907', '20260906', '20260905', '20260904', '20260903'])
    expect(left.filter((f) => f.kind === 'vor-import')).toHaveLength(1)
    expect(existsSync(join(d, 'eigene-datei.zip'))).toBe(true)
    const newest = new Date(2026, 8, 7, 10, 0, 0).getTime()
    expect(autoBackupDue(d, newest + BACKUP_AUTO_INTERVAL_MS - 1000)).toBe(false)
    expect(autoBackupDue(d, newest + BACKUP_AUTO_INTERVAL_MS)).toBe(true)
    expect(autoBackupDue(join(root, 'gibt-es-nicht'))).toBe(true)
  })

  it('Sicherung einer Sicherung: der Ordner datensicherung/ gehoert nie hinein', () => {
    const src = sourceDir()
    const texts = zipTexts(exportFrom(src))
    expect([...texts.keys()].some((n) => n.startsWith('datensicherung'))).toBe(false)
  })
})
