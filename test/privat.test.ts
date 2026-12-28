// Nichts Privates im Repository: scripts/privat.mjs prueft alle verfolgten Dateien, .githooks/pre-push alles, was hochgeladen wuerde - mit
// echten Pushes in Wegwerf-Repositorys. Nur erfundene Daten; was die Pruefung meldet, ist hier zusammengesetzt, damit die Datei selbst sauber bleibt.
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = join(__dirname, '..')
interface Privat {
  MARKE: string
  funde(text: string, liste?: RegExp[] | null): { zeile: number; art: string }[]
  muster(begriff: string): RegExp | null
  namenDiesesPCs(o: { anmeldung?: string; rechner?: string; name?: string; mail?: string; offen?: string[] }): RegExp[]
  autorFehler(name: string, mail: string): string | null
  pruefe(dir: string, dateien?: string[], liste?: RegExp[] | null): string[]
}
const privat = (await import(pathToFileURL(join(root, 'scripts', 'privat.mjs')).href)) as Privat
const WER = 'mustermensch', ECHT = 'erfunden@' + 'post.de', LINK = `https://claude.ai/${'code'}/session_01Abc`
const WORT = 'quittenberg' // steht fuer ein Wort aus der eigenen Liste

describe('Pruefung der Dateien', () => {
  it.runIf(existsSync(join(root, '.git')))('alle verfolgten Dateien und Dateinamen sind sauber', () => {
    expect(privat.pruefe(root), 'Privates neutral ersetzen').toEqual([])
  }, 60_000)

  it('erkennt echte Ordner, Adressen, Links, Schluessel und Rechnernamen', () => {
    for (const t of [`C:\\Users\\${WER}\\Desktop`, `c:/Users/${WER}`, `"C:\\\\Users\\\\${WER}\\\\x"`, `/home/${WER}/x`, `/mnt/windows/Users/${WER}`, `(/Users/${WER})`,
      `/c/Users/${WER}/x`, `(/d/Users/${WER})`, `/cygdrive/c/Users/${WER}`, `/run/media/${WER}/Daten`, `cd /media/${WER}/Daten`, `C:\\Users\\Anna ${WER}\\x`, `"C:\\\\Users\\\\Anna Lena ${WER}\\\\x"`,
      `${WER}@web.de`, ECHT, 'info@' + 'quitten-müller.de', 'jörg@' + 'post.de', 'noreply@' + 'quitten-mueller.de', LINK, `https://claude.ai/${'chat'}/1234-5678`, `gh${'p'}_${'a'.repeat(36)}`, `DESKTOP-${'4F7K2QX'}`]) expect(privat.funde(t), t).toHaveLength(1)
    expect(privat.funde(`a\nb\n/home/${WER}/x`)[0]!.zeile).toBe(3)
  })

  it('erkennt Schluessel von Hugging Face, Google, GitLab, npm, Groq, Slack und WireGuard sowie Anmelde-Token', () => {
    const z = 'Ab3'.repeat(20)
    for (const [vorn, rest] of [['hf', `_${z.slice(0, 34)}`], ['AIza', z.slice(0, 35)], ['glpat', `-${z.slice(0, 20)}`], ['npm', `_${z.slice(0, 36)}`], ['gsk', `_${z.slice(0, 52)}`], ['xoxb', `-${z.slice(0, 40)}`],
      ['eyJ', `${z.slice(0, 20)}.${'eyJ'}${z.slice(0, 40)}.${z.slice(0, 43)}`], ['Private', `Key = ${z.slice(0, 43)}=`]] as const) expect(privat.funde(`x = "${vorn}${rest}"`), vorn).toEqual([{ zeile: 1, art: 'Schluessel oder Token' }])
    for (const t of ['hf_transfer', 'npm_config_cache', 'npm_package_version', 'AIzaSy...', 'eyJhbGciOi...', 'glpat-DEIN-TOKEN', 'PrivateKey = ...']) expect(privat.funde(t), t).toEqual([])
  })

  it('Alltaegliches und Erfundenes geht durch', () => {
    for (const t of ['C:\\Users\\anna\\Projekte', 'C:\\Users\\max\\x', '/home/erfunden/x', '/home/node/app', '/home/ubuntu', '/home/runner/work', '%USERPROFILE%\\x', 'C:\\Users\\<Name>', '/^C:\\\\Users/.test(p)', 'https://x.test/home/seite',
      'C:\\Users\\anna und D:\\Daten', 'C:\\Users\\anna oder ich/du', 'C:\\Users\\Jürgen Müller\\x', '/c/Users/anna/x', '/media/usb/x', '/media/anna/Daten', 'https://x.test/media/kopf/a.png', 'src="/media/logo.png"', 'https://x.test/v/users/liste',
      'anna@beispiel.de', '1+name@users.noreply.github.com', 'noreply@anthropic.com', 'git@github.com:besitzer/projekt.git', 'support@github.com', 'logo@2x.png', 'bild@1.5x.webp',
      'wetter-app@1.0.0', 'paket@1.2.3-beta.rc', 'eslint@8.x', 'github_pat_erfunden', 'claude.ai/code', 'DESKTOP-SHORTCUT', `data:image/webp;base64,${'QWxsZXM+'.repeat(9)}`]) expect(privat.funde(t), t).toEqual([])
  })

  it('eigene Woerter: jede Form ab fuenf Buchstaben, kurze nur als ganzes Wort, mehrere zusammen mit beliebigem Trenner', () => {
    const trifft = (begriff: string, t: string): boolean => privat.funde(t, [privat.muster(begriff)!]).length > 0
    for (const t of ['Quittenberg', 'Quittenbergs Rechner', 'die quittenbergsche Loesung', 'forgequittenberg', 'quittenberg-pc', 'de.quittenberg.app', 'QuittenbergPC', 'x_QUITTENBERG_y']) expect(trifft(WORT, t), t).toBe(true)
    expect(trifft(WORT, 'Quitten am Berg')).toBe(false)
    for (const t of ['Ubo', 'ubos PC', 'die ubosche Art', 'a/ubo/b']) expect(trifft('ubo', t), t).toBe(true)
    for (const t of ['Kubota', 'ubootfahrt']) expect(trifft('ubo', t), t).toBe(false)
    for (const t of ['Ablage\\Rezepte', 'ablage/rezepte/x', 'Ablage > Rezepte', 'Ablage\\\\Rezepte', 'AblageRezepte']) expect(trifft('Ablage Rezepte', t), t).toBe(true)
    expect(trifft('Ablage Rezepte', 'Ablage der Rezepte')).toBe(false)
    expect(trifft('Mühlenhof', 'der Muehlenhof')).toBe(true)
    expect(privat.funde(`x ${WORT} y`, [privat.muster(WORT)!])[0]!.art).not.toContain(WORT) // die Meldung nennt das Wort nicht
  })

  it('nennt Dateien, die nie ins Repository gehoeren', () => {
    for (const d of ['FORGE.md', 'a/__pycache__/b.txt', 'x.pyc', 'forge-release.keystore', 'privat-woerter.txt']) expect(privat.pruefe(tmpdir(), [d], null), d).toEqual([`${d}: gehoert nicht ins Repository`])
  })
})

const sh = ['sh', 'C:\\Program Files\\Git\\bin\\sh.exe'].find((s) => spawnSync(s, ['-c', 'exit 0']).status === 0)
describe('Inhalt statt Endung oder Einstellung', () => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-privat-inhalt-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const pruefe = (name: string, b: Buffer | string, ...woerter: string[]): string[] => { writeFileSync(join(dir, name), b); return privat.pruefe(dir, [name], woerter.map((w) => privat.muster(w)!)) }
  const le = (s: string): Buffer => Buffer.from(s, 'utf16le'), be = (s: string): Buffer => le(s).swap16()
  const TEXT = `Zeile\r\nMail ${ECHT}\r\nC:\\Users\\${WER}\\Desktop\r\ngh${'p'}_${'a'.repeat(36)}\r\n`
  const alles = (d: string): unknown[] => [expect.stringContaining(`${d}:3 Ordner eines Benutzers`), expect.stringContaining(`${d}:2 E-Mail-Adresse`), `${d}:4 Schluessel oder Token`]

  it('eine Textdatei in UTF-16 (so schreibt ">" in Windows PowerShell) wird wie jede andere geprueft', () => {
    expect(pruefe('le.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), le(TEXT)]))).toEqual(alles('le.txt'))
    expect(pruefe('be.txt', Buffer.concat([Buffer.from([0xfe, 0xff]), be(TEXT)]))).toEqual(alles('be.txt'))
    expect(pruefe('ohne-kennung.txt', le(TEXT))).toEqual(alles('ohne-kennung.txt'))
    // ">>" haengt UTF-16 an eine Datei in UTF-8, auch an ungerader Stelle
    for (const vorn of ['ab', 'abc']) expect(pruefe('gemischt.txt', Buffer.concat([Buffer.from(vorn), le(`\r\n${ECHT}\r\n`)])).join()).toContain('E-Mail-Adresse')
    expect(pruefe('sauber.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), le('C:\\Users\\anna\\x, anna@beispiel.de\r\n')]))).toEqual([])
  })

  it('alte Zeichentabelle (Windows-1252), Textdatei mit der Endung eines Bildes, Verknuepfung', () => {
    expect(pruefe('alt.txt', Buffer.from('der Mühlenhof', 'latin1'), 'Mühlenhof')).toEqual(['alt.txt:1 Wort aus deiner eigenen Liste'])
    expect(pruefe('notiz.png', `eins\n${ECHT}`)).toEqual([`notiz.png:2 E-Mail-Adresse: ${ECHT}`])
    if (process.platform === 'win32') return
    symlinkSync(`/home/${WER}/x`, join(dir, 'link'))
    expect(privat.pruefe(dir, ['link'], null)).toEqual([`link:1 Ordner eines Benutzers: /home/${WER}`])
  })

  it('Bild: Wort in jeder Speicherform, mit Umlaut und kurz; Schluessel und Ordner auch; Zufallszeichen schlagen nicht an', () => {
    const vorn = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0]), bild = (b: Buffer): Buffer => Buffer.concat([vorn, b, Buffer.from([0, 0xfe, 0x81])])
    const wort = ['a.png: Wort aus deiner eigenen Liste in einer Binaerdatei']
    for (const b of [Buffer.from(WORT), le(WORT), Buffer.concat([Buffer.from([7]), le(WORT)]), be(WORT)]) expect(pruefe('a.png', bild(b), WORT)).toEqual(wort)
    for (const b of [Buffer.from('Mühlenhof'), Buffer.from('Mühlenhof', 'latin1'), le('Mühlenhof')]) expect(pruefe('a.png', bild(b), 'Mühlenhof')).toEqual(wort)
    expect(pruefe('a.png', bild(Buffer.from('ubot')), 'ubot')).toEqual(wort)
    expect(pruefe('a.png', bild(Buffer.from('tEXtAuthor\0Ubo\0\0')), 'ubo')).toEqual(wort)
    expect(pruefe('a.png', bild(Buffer.from('tEXtAuthor\0Kubota\0\0')), 'ubo')).toEqual([])
    expect(pruefe('a.png', bild(Buffer.from(` gh${'p'}_${'a'.repeat(36)} /home/${WER}/x `)))).toEqual(['a.png: Ordner eines Benutzers in einer Binaerdatei', 'a.png: Schluessel oder Token in einer Binaerdatei'])
    // zwei Megabyte Zufall, immer dieselben
    const zufall = Buffer.alloc(2_000_000)
    for (let i = 0, x = 7; i < zufall.length; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; zufall[i] = x >>> 16 }
    expect(pruefe('a.png', bild(zufall), WORT, 'ubo', 'rx')).toEqual([])
  })
})

describe('Name dieses PCs, ohne dass jemand ihn aufschreibt', () => {
  const trifft = (o: Parameters<Privat['namenDiesesPCs']>[0], t: string): boolean => privat.funde(t, privat.namenDiesesPCs(o)).length > 0
  it('Anmeldename, Rechnername, Name und Mail aus den Git-Einstellungen zaehlen', () => {
    expect(trifft({ anmeldung: WORT }, `auf ${WORT}s Rechner`)).toBe(true)
    expect(trifft({ rechner: 'WERK-HOLUNDER.fritz.box' }, 'der werk-holunder hier')).toBe(true)
    for (const t of ['Lotte Quittenberg', 'quittenberg, lotte', 'von Lotte', 'lotte.quittenberg']) expect(trifft({ name: 'Lotte Quittenberg', mail: 'lotte.quittenberg@post.test' }, t), t).toBe(true)
    expect(trifft({ name: 'Lotte Quittenberg' }, 'Schalotte')).toBe(false) // ein einzelner Name nur als ganzes Wort
    expect(trifft({ mail: 'holunder99@post.test' }, 'x/holunder99/y')).toBe(true)
    expect(privat.funde(WORT, privat.namenDiesesPCs({ anmeldung: WORT }))[0]!.art).toBe('Name dieses PCs oder aus deinen Git-Einstellungen')
  })
  it('Allgemeines, Werkzeuge, Kurzes und der GitHub-Name nicht', () => {
    for (const o of [{ anmeldung: 'root' }, { anmeldung: 'runner' }, { anmeldung: 'Administrator' }, { anmeldung: 'Ubo' }, { rechner: 'vm' }, { rechner: 'anna-laptop' }, { rechner: 'ip-172-31-5-6' }, { name: 'Claude', mail: 'noreply@anthropic.com' }, { name: 'forge' },
      { name: 'garten-werk', mail: '12+garten-werk@users.noreply.github.com' }, { anmeldung: 'garten-werk', offen: ['Garten-Werk'] }, {}]) expect(privat.namenDiesesPCs(o), JSON.stringify(o)).toEqual([])
  })
  it('noreply@ einer eigenen Domain ist eine echte Adresse', () => {
    for (const m of ['noreply@anthropic.com', 'noreply@github.com', 'no-reply@google.com']) expect(privat.autorFehler('Claude', m), m).toBeNull()
    expect(privat.autorFehler('Claude', 'noreply@' + 'quitten-mueller.de')).toBe('echte E-Mail-Adresse')
  })
})

describe.runIf(!!sh)('pre-push mit echten Pushes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-privat-hook-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'leer'), '')
  const NUR = '1+claude@users.noreply.github.com'
  const basis = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_|^FORGE_PRIVAT$/.test(k))), GIT_CONFIG_GLOBAL: join(dir, 'leer'), GIT_CONFIG_NOSYSTEM: '1', GIT_EDITOR: 'true' }
  type Wer = { an?: string; ae?: string; cn?: string; ce?: string }
  const lauf = (wo: string, a: string[], w: Wer = {}, env: Record<string, string> = {}): { code: number | null; text: string } => {
    const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: wo, encoding: 'utf8', env: { ...basis, GIT_AUTHOR_NAME: w.an ?? 'Claude', GIT_AUTHOR_EMAIL: w.ae ?? 'noreply@anthropic.com', GIT_COMMITTER_NAME: w.cn ?? 'claude', GIT_COMMITTER_EMAIL: w.ce ?? NUR, ...env } })
    return { code: r.status, text: r.stdout + r.stderr }
  }
  const git = (wo: string, ...a: string[]): string => { const r = lauf(wo, a); if (r.code) throw new Error(r.text); return r.text.trim() }
  let n = 0, q = '', server = ''
  const neuerServer = (): string => { const s = join(dir, `server-${++n}.git`); git(dir, 'init', '-q', '--bare', '-b', 'master', s); return s }
  const schreibe = (wo: string, d: string, t: string | Buffer): void => { mkdirSync(dirname(join(wo, d)), { recursive: true }); writeFileSync(join(wo, d), t) }
  const commit = (wo: string, w: Wer = {}, text = `Erfundener Commit ${++n}`, dateien: Record<string, string | Buffer> = {}): string => {
    appendFileSync(join(wo, 'STAND.md'), `${++n}\n`); appendFileSync(join(wo, 'NEUIGKEITEN.json'), `${n}\n`)
    for (const [d, t] of Object.entries(dateien)) schreibe(wo, d, t)
    git(wo, 'add', '-A')
    const r = lauf(wo, ['commit', '-q', '-m', text], w)
    if (r.code) throw new Error(r.text)
    return git(wo, 'rev-parse', '--short', 'HEAD')
  }
  const push = (wo: string, ...was: string[]): { code: number | null; text: string } => { const r = lauf(wo, ['push', '-q', 'origin', ...(was.length ? was : ['HEAD'])]); return { code: r.code, text: r.text.replace(/^Hinweis: ohne eigene Wortliste.*\n/m, '') } }
  const einrichten = (wo: string): void => { git(wo, 'config', 'core.hooksPath', join(root, '.githooks')) }
  const liste = (...z: string[]): void => writeFileSync(join(q, '.git', 'privat-woerter.txt'), z.join('\n'))
  /** Tippt die Befehle aus der Meldung ab (mit einer noreply-Adresse statt des Platzhalters). */
  const befolge = (text: string): void => {
    for (const z of text.split('\n').filter((l) => /^ {2}git /.test(l))) {
      const r = spawnSync(sh!, ['-c', z.trim().replaceAll('DEIN-GITHUB-NAME', 'anna').replace(/ {4,}\(.*\)$/, '')], { cwd: q, encoding: 'utf8', env: basis })
      expect(r.status, z + r.stderr).toBe(0)
    }
  }
  beforeEach(() => {
    q = join(dir, `q-${++n}`); server = neuerServer()
    git(dir, 'init', '-q', '-b', 'master', q)
    einrichten(q)
    git(q, 'config', 'user.name', 'Claude'); git(q, 'config', 'user.email', 'noreply@anthropic.com')
    git(q, 'remote', 'add', 'origin', server)
  })

  it('Sauberes geht durch: erster Push, Zweig mit Umlaut, Zusammenfuehrung, Etikett, Loeschen - die Hinweise bleiben kurz', () => {
    commit(q, {}, 'Anfang', { 'a.txt': 'logo@2x.png /home/node git@github.com:a/b.git' })
    expect(push(q)).toEqual({ code: 0, text: '' })
    git(q, 'checkout', '-q', '-b', 'grün')
    commit(q, { an: 'anna', ae: '12+Anna@users.noreply.github.com', cn: 'GitHub', ce: 'noreply@github.com' }, 'Titel | mit Strich\n\nCo-Authored-By: Claude <noreply@anthropic.com>')
    expect(push(q)).toEqual({ code: 0, text: '' })
    git(q, 'checkout', '-q', 'master')
    git(q, 'merge', '-q', '--no-ff', '-m', 'Zusammen', 'grün')
    git(q, 'tag', '-a', 'v1', '-m', 'Etikett')
    expect(push(q, 'HEAD', 'v1', ':grün')).toEqual({ code: 0, text: '' })
    // ohne eigene Liste sagt der Hook das in einer Zeile
    commit(q)
    expect(lauf(q, ['push', '-q', 'origin', 'HEAD']).text).toMatch(/^Hinweis: ohne eigene Wortliste[^\n]*\n$/)
  }, 60_000)

  it('Autor oder Committer: echte Adresse und fremder Name werden abgelehnt, die genannten Befehle beheben es', () => {
    commit(q); push(q)
    for (const w of [{ ae: ECHT }, { ce: ECHT }, { an: WER, ae: NUR }, { cn: WER, ce: 'noreply@anthropic.com' }] as Wer[]) {
      const h = commit(q, w, 'Betroffen')
      commit(q)
      const r = push(q)
      expect(r.code).not.toBe(0)
      expect(r.text).toMatch(new RegExp(`PUSH ABGELEHNT: 1 Commit[\\s\\S]*${h} {2}Autor oder Committer: (echte E-Mail-Adresse|Name ist nicht der GitHub-Name)[\\s\\S]*git config user\\.email[\\s\\S]*git rebase -r ${h}~1 --exec`))
      expect(r.text).not.toContain(ECHT)
      befolge(r.text)
      expect(push(q)).toEqual({ code: 0, text: '' })
    }
  }, 60_000)

  it('schon der allererste Commit: auch dafuer stimmt der Befehl', () => {
    commit(q, { ae: ECHT }); commit(q)
    const r = push(q)
    expect(r.text).toContain('git rebase -r --root --exec')
    befolge(r.text)
    expect(push(q)).toEqual({ code: 0, text: '' })
  }, 60_000)

  it('Commit-Text: Adresse und eigenes Wort werden abgelehnt; beim letzten Commit genuegt amend', () => {
    commit(q); push(q); liste('# meine Liste', WORT)
    commit(q, {}, `Fix\n\nauf ${WORT}s Rechner`)
    const r = push(q)
    expect(r.text).toMatch(/Commit-Text, Zeile 3: Wort aus deiner eigenen Liste[\s\S]*\n {2}git commit --amend\n?/)
    expect(r.text).not.toContain(WORT)
    git(q, 'commit', '-q', '--amend', '-m', 'Fix')
    expect(push(q)).toEqual({ code: 0, text: '' })
    commit(q, {}, `Fix\n\nCo-Authored-By: Anna <${ECHT}>`); commit(q)
    expect(push(q).text).toMatch(/Zeile 3: E-Mail-Adresse[\s\S]*git rebase -r -i \w+~1/)
    git(q, 'reset', '-q', '--hard', 'origin/master')
    commit(q, {}, `Fix\n\nCo-authored-by: ${WER} <1+anna@users.noreply.github.com>`)
    expect(push(q).text).toContain('Commit-Text, Mitautor: Name ist nicht der GitHub-Name')
    git(q, 'commit', '-q', '--amend', '-m', 'Fix\n\nCo-authored-by: Anna <1+anna@users.noreply.github.com>\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>')
    expect(push(q)).toEqual({ code: 0, text: '' })
  }, 60_000)

  it('Datei: Privates in einem Commit dazwischen zaehlt, auch wenn der naechste es wieder loescht - die Befehle beheben es', () => {
    commit(q); push(q); liste(WORT)
    const h = commit(q, {}, 'Rein', { 'src/a.txt': `eins\n${WORT}\n`, 'b.txt': `/home/${WER}/x` })
    commit(q, {}, 'Raus', { 'src/a.txt': 'eins\n', 'b.txt': 'x' })
    const r = push(q)
    expect(r.text).toMatch(new RegExp(`1 Commit[\\s\\S]*${h} {2}b\\.txt: Ordner eines Benutzers[\\s\\S]*${h} {2}src/a\\.txt: Wort aus deiner eigenen Liste[\\s\\S]*git reset --soft ${h}~1`))
    befolge(r.text)
    expect(push(q)).toEqual({ code: 0, text: '' })
    // nur der letzte Commit: berichtigen und amend
    commit(q, {}, 'Letzter', { 'b.txt': `/home/${WER}/x` })
    const l = push(q)
    writeFileSync(join(q, 'b.txt'), 'y')
    befolge(l.text)
    expect(push(q)).toEqual({ code: 0, text: '' })
    // was schon auf dem Server liegt oder nur geloescht wird, zaehlt nicht
    commit(q, {}, 'Weg', { 'b.txt': '' })
    expect(push(q)).toEqual({ code: 0, text: '' })
  }, 60_000)

  it('Dateiname, Bild, Zusammenfuehrung, Etikett und Zweigname werden mitgeprueft', () => {
    commit(q); push(q); liste(WORT)
    commit(q, {}, 'Name', { [`docs/${WORT}.txt`]: 'x', 'x.keystore': 'x' })
    expect(push(q).text).toMatch(/Dateiname: Wort aus deiner eigenen Liste[\s\S]*x\.keystore: gehoert nicht ins Repository/)
    git(q, 'reset', '-q', '--hard', 'HEAD~1')
    commit(q, {}, 'Bild', { 'bild.png': `\0\0tEXt ${WORT} \0` })
    expect(push(q).text).toContain('bild.png: Wort aus deiner eigenen Liste in einer Binaerdatei')
    git(q, 'reset', '-q', '--hard', 'HEAD~1')
    git(q, 'checkout', '-q', '-b', 'neben'); commit(q, {}, 'Neben', { 'n.txt': 'n' })
    git(q, 'checkout', '-q', 'master'); git(q, 'merge', '-q', '--no-ff', '--no-commit', 'neben'); writeFileSync(join(q, 'n.txt'), `n ${WORT}`); git(q, 'commit', '-q', '-am', 'Zusammen')
    expect(push(q).text).toMatch(/n\.txt: Wort aus deiner eigenen Liste/)
    git(q, 'reset', '-q', '--hard', 'HEAD~1')
    git(q, 'tag', '-a', 'v1', '-m', `fuer ${WORT}`)
    expect(push(q, 'v1').text).toContain('Etikett, Text: Wort aus deiner eigenen Liste')
    expect(push(q, `HEAD:refs/heads/${WORT}/neu`).text).toMatch(/der Name selbst[\s\S]*git branch -m/)
  }, 60_000)

  it('Textdatei, die git fuer binaer haelt: UTF-16 und .gitattributes mit -diff werden trotzdem gelesen, Altes zaehlt nicht', () => {
    const u16 = (s: string): Buffer => Buffer.from(`\ufeff${s}`, 'utf16le')
    commit(q); push(q)
    commit(q, {}, 'Ausgabe', { 'ausgabe.txt': u16(`Zeile\r\n${ECHT}\r\n`) })
    expect(push(q).text).toContain('ausgabe.txt: E-Mail-Adresse')
    git(q, 'reset', '-q', '--hard', 'HEAD~1')
    commit(q, {}, 'Versteckt', { '.gitattributes': '/geheim.txt -diff\n', 'geheim.txt': `${ECHT}\ngh${'p'}_${'a'.repeat(36)}\n` })
    expect(push(q).text).toMatch(/geheim\.txt: E-Mail-Adresse[\s\S]*geheim\.txt: Schluessel oder Token/)
    // was schon oben liegt, haelt keinen spaeteren Commit auf
    lauf(q, ['push', '-q', '--no-verify', 'origin', 'HEAD'])
    commit(q, {}, 'Mehr', { 'geheim.txt': `${ECHT}\ngh${'p'}_${'a'.repeat(36)}\nneu\n` })
    expect(push(q)).toEqual({ code: 0, text: '' })
  }, 60_000)

  it.runIf(process.platform !== 'win32')('Dateinamen, die git in Anfuehrungszeichen setzt (Backslash, ", Zeilenumbruch): Name und Inhalt zaehlen', () => {
    commit(q); push(q); liste(WORT)
    commit(q, {}, 'Pfad', { [`C:\\Users\\${WORT}\\notiz.md`]: `${WORT} ${ECHT}` })
    expect(push(q).text).toMatch(/notiz\.md: Dateiname: Ordner eines Benutzers[\s\S]*notiz\.md: Dateiname: Wort[\s\S]*notiz\.md: E-Mail-Adresse[\s\S]*notiz\.md: Wort aus deiner/)
    git(q, 'reset', '-q', '--hard', 'HEAD~1')
    commit(q, {}, 'Zitat', { '0 "zitat".md': WORT, 'a\nb.md': ECHT })
    expect(push(q).text).toMatch(/0 "zitat"\.md: Wort aus deiner[\s\S]*a\?b\.md: E-Mail-Adresse/)
  }, 60_000)

  it('Etikett auf Etikett, Etikett auf Dateien ohne Commit, Zusammenfuehrung mit einem Etikett', () => {
    commit(q); push(q); liste(WORT)
    git(q, 'tag', '-a', 'innen', '-m', `fuer ${WORT}`); git(q, 'tag', '-a', 'aussen', '-m', 'sauber', 'innen')
    expect(push(q, 'aussen').text).toContain('Etikett, Text: Wort aus deiner eigenen Liste')
    git(q, 'tag', '-d', 'innen', 'aussen')
    git(q, 'tag', 'baum', 'HEAD^{tree}'); git(q, 'tag', '-a', 'baum2', '-m', 'x', 'HEAD^{tree}')
    for (const b of ['baum', 'baum2']) expect(push(q, b).text, b).toMatch(new RegExp(`PUSH ABGELEHNT[\\s\\S]*${b}: zeigt nicht auf einen Commit`))
    // Beim Zusammenfuehren mit einem unterschriebenen Etikett legt git dessen ganzen Text in den Kopf des Commits (hier nachgebaut)
    commit(q, {}, 'Zusammen')
    const roh = git(q, 'cat-file', 'commit', 'HEAD'), [kopf, ...text] = roh.split('\n\n')
    const neu = spawnSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: q, encoding: 'utf8', env: basis, input: `${kopf}\nmergetag object ${git(q, 'rev-parse', 'HEAD~1')}\n type commit\n tag v2\n tagger Claude <noreply@anthropic.com> 1700000000 +0000\n \n Stand von ${WORT}\n\n${text.join('\n\n')}\n` }).stdout.trim()
    git(q, 'reset', '-q', '--hard', neu)
    expect(push(q).text).toContain('Text des Etiketts, mit dem zusammengefuehrt wurde: Wort aus deiner eigenen Liste')
  }, 60_000)

  it('ohne eigene Wortliste: abgelehnt, sobald die Zaehl-Datei der Builds im Repository liegt; eine leere Liste genuegt', () => {
    commit(q, {}, 'Eins', { [privat.MARKE]: '1000\n' })
    const r = push(q)
    expect([r.code === 0, r.text]).toEqual([false, expect.stringMatching(/fehlt deine Liste privater Woerter[\s\S]*privat-woerter\.txt im Ordner \.git[\s\S]*\n {2}node scripts\/privat\.mjs --ohne-liste/)])
    const ohne = (): string => execFileSync(process.execPath, [join(root, 'scripts', 'privat.mjs'), '--ohne-liste'], { cwd: q, encoding: 'utf8', env: basis })
    expect(ohne()).toContain('Leere Liste angelegt')
    expect(push(q)).toEqual({ code: 0, text: '' })
    liste(WORT)
    expect(ohne()).toContain('bleibt, wie sie ist')
    expect(readFileSync(join(q, '.git', 'privat-woerter.txt'), 'utf8')).toBe(WORT)
  }, 60_000)

  it('Name und Mail aus "git config --global" zaehlen von selbst; "!wort" in der Liste nimmt eines aus', () => {
    commit(q); push(q)
    const global = join(dir, 'global.txt'); writeFileSync(global, `[user]\n\tname = Lotte Quittenberg\n\temail = holunder99@post.test\n`)
    const mitGlobal = (): { code: number | null; text: string } => lauf(q, ['push', '-q', 'origin', 'HEAD'], {}, { GIT_CONFIG_GLOBAL: global })
    commit(q, {}, 'Fuer Lotte', { 'a.txt': 'x/Holunder99/y' })
    const r = mitGlobal()
    expect(r.text).toMatch(/Commit-Text, Zeile 1: Name dieses PCs[\s\S]*a\.txt: Name dieses PCs oder aus deinen Git-Einstellungen/)
    expect(r.text).not.toMatch(/holunder|lotte/i)
    liste('!lotte', '!holunder99')
    expect(mitGlobal().code).toBe(0)
  }, 60_000)

  it('Wortliste, wie Windows sie speichert: UTF-16 in beiden Richtungen und alte Zeichentabelle', () => {
    commit(q); push(q); commit(q, {}, 'x', { 'a.txt': 'der Mühlenhof' })
    const datei = join(q, '.git', 'privat-woerter.txt'), u = Buffer.from('\ufeffMühlenhof\r\n', 'utf16le')
    for (const b of [u, Buffer.from(u).swap16(), Buffer.from('Mühlenhof\r\n', 'latin1'), Buffer.from('\ufeffMühlenhof\n')]) { writeFileSync(datei, b); expect(push(q).text).toContain('a.txt: Wort aus deiner eigenen Liste') }
  }, 60_000)

  it('Link auf eine Claude-Sitzung im Commit-Text: verboten, sobald die Zaehl-Datei der Builds im Repository liegt', () => {
    commit(q, {}, `Eins\n\nClaude-Session: ${LINK}`)
    expect(push(q)).toEqual({ code: 0, text: '' })
    liste(WORT); commit(q, {}, 'Zwei', { [privat.MARKE]: '1000\n' }); push(q)
    commit(q, {}, `Drei\n\nText\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nClaude-Session: ${LINK}`); commit(q)
    const r = push(q)
    expect(r.text).toMatch(/Commit-Text: Link auf eine Claude-Sitzung[\s\S]*git rebase -r \w+~1 --exec "git log/)
    befolge(r.text)
    expect(push(q)).toEqual({ code: 0, text: '' })
    expect(git(q, 'log', '-1', '--format=%B', 'HEAD~1')).toBe('Drei\n\nText\n\nCo-Authored-By: Claude <noreply@anthropic.com>')
  }, 60_000)

  it('unter der alten Adresse liegt ein anderes Repository: die gemerkten Zweige taeuschen nicht, nichts Altes geht hinaus', () => {
    commit(q, { ae: ECHT }, 'Alt'); lauf(q, ['push', '-q', '--no-verify', 'origin', 'HEAD']); git(q, 'fetch', '-q')
    const anderes = join(dir, `anderes-${++n}`); git(dir, 'init', '-q', '-b', 'master', anderes)
    commit(anderes, {}, 'Neu', { [privat.MARKE]: '1000\n' })
    const neu = neuerServer(); git(anderes, 'push', '-q', '--no-verify', neu, 'HEAD:master')
    commit(q, {}, 'Arbeit') // zum bisherigen Server ist das in Ordnung
    expect(push(q)).toEqual({ code: 0, text: '' })
    commit(q)
    git(q, 'remote', 'set-url', 'origin', neu)
    git(q, 'checkout', '-q', '-b', 'arbeit')
    liste(WORT)
    expect(push(q).text).toMatch(/gehoert zu einem anderen Repository[\s\S]*git clone[\s\S]*git remote set-url origin/)
    expect(git(neu, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/master')
    // auch nicht, wenn jemand beide zusammengefuehrt hat
    git(q, 'fetch', '-q', neu, 'master'); git(q, 'merge', '-q', '--allow-unrelated-histories', '-X', 'ours', '-m', 'Beide', 'FETCH_HEAD')
    expect(push(q).text).toContain('gehoert zu einem anderen Repository')
    // antwortet der Server nicht, geht nichts ungeprueft hinaus
    git(q, 'remote', 'set-url', 'origin', join(dir, 'gibt-es-nicht.git'))
    const r = spawnSync(process.execPath, [join(root, 'scripts', 'privat.mjs'), '--push', 'origin', join(dir, 'gibt-es-nicht.git')], { cwd: q, encoding: 'utf8', env: basis, input: `refs/heads/arbeit ${git(q, 'rev-parse', 'HEAD')} refs/heads/arbeit ${'0'.repeat(40)}\n` })
    expect([r.status, r.stdout]).toEqual([1, expect.stringContaining('Der Server antwortet nicht')])
  }, 60_000)

  it('unvollstaendige Kopie (shallow) einer fremden Historie: ebenso abgelehnt; der eigene Server und die eigene Kopie gehen', () => {
    for (let i = 0; i < 3; i++) commit(q)
    push(q)
    const flach = join(dir, `flach-${++n}`)
    git(dir, 'clone', '-q', '--depth', '1', pathToFileURL(server).href, flach); einrichten(flach)
    commit(flach)
    expect(push(flach)).toEqual({ code: 0, text: '' })
    commit(flach); git(flach, 'remote', 'set-url', 'origin', neuerServer())
    expect(push(flach).text).toContain('gehoert zu einem anderen Repository')
  }, 60_000)

  it('der Server ist weiter als dieser Ordner: ein neuer Zweig geht trotzdem hoch, Altes auf dem Server zaehlt nicht als neu', () => {
    commit(q, { ae: ECHT }, 'Laengst oben'); lauf(q, ['push', '-q', '--no-verify', 'origin', 'HEAD'])
    const zweiter = join(dir, `zweiter-${++n}`); git(dir, 'clone', '-q', server, zweiter); einrichten(zweiter)
    commit(q); push(q)
    git(zweiter, 'checkout', '-q', '-b', 'neu'); commit(zweiter)
    expect(push(zweiter)).toEqual({ code: 0, text: '' })
  }, 60_000)

  it('mehr als zwanzig betroffene Commits: kein Rat zum Umschreiben, sondern frisch klonen', () => {
    for (let i = 0; i < 21; i++) lauf(q, ['commit', '-q', '--allow-empty', '-m', `Alt ${i}`], { ae: ECHT })
    commit(q)
    const r = push(q)
    expect([r.code === 0, /21 Commit/.test(r.text), /frisch klonen/.test(r.text), /rebase/.test(r.text)]).toEqual([false, true, true, false])
  }, 60_000)

  it('die eigene Liste gilt auch in weiteren Arbeitsordnern; FORGE_PRIVAT geht vor, eine fehlende Datei dort ist ein Fehler', () => {
    commit(q); push(q); liste(WORT)
    const w = join(dir, `arbeit-${++n}`); git(q, 'worktree', 'add', '-q', '-b', 'zweit', w)
    commit(w, {}, 'x', { 'a.txt': WORT })
    expect(push(w).text).toContain('a.txt: Wort aus deiner eigenen Liste')
    writeFileSync(join(dir, 'andere.txt'), 'holunderbusch\n')
    expect(lauf(w, ['push', '-q', 'origin', 'HEAD'], {}, { FORGE_PRIVAT: join(dir, 'gibt-es-nicht.txt') })).toMatchObject({ code: 1, text: expect.stringContaining('FORGE_PRIVAT') })
    expect(lauf(w, ['push', '-q', 'origin', 'HEAD'], {}, { FORGE_PRIVAT: join(dir, 'andere.txt') })).toMatchObject({ code: 0 })
  }, 60_000)

  it('STAND.md bleibt Pflicht', () => {
    commit(q); push(q)
    git(q, 'commit', '-q', '--allow-empty', '-m', 'ohne Stand')
    expect(push(q).text).toContain('aendern STAND.md nicht')
  }, 60_000)
})

it('Hook ist ausfuehrbar eingetragen', () => {
  expect(execFileSync('git', ['ls-files', '-s', '.githooks/pre-push'], { cwd: root, encoding: 'utf8' })).toMatch(/^100755 /)
})
