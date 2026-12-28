// Skills-Ordner (Welle 6, CORE-B): Kopf-Parser (beide Formate), global/Projekt, Beispiel-Skill, use_skill, Kuerzung, Promptblock.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  parseSkillHead, listSkills, readSkill, truncateSkill, ensureExampleSkill, projectSkillsDir,
  EXAMPLE_SKILL, EXAMPLE_SKILL_NAME, SKILL_MAX_CHARS
} from '@core/skills/store'
import { skillsPromptBlock as blockFromList } from '@core/skills/store'
import { skillsPromptBlock } from '@core/skills/index'
import { useSkillTool } from '@core/tools/use_skill'
import type { SkillsApi, ToolContext } from '@core/types'

let root: string
let globalDir: string
let cwd: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'forge-skills-'))
  globalDir = join(root, 'global')
  cwd = join(root, 'projekt')
  await mkdir(globalDir, { recursive: true })
  await mkdir(cwd, { recursive: true })
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function writeSkill(base: string, folder: string, md: string): Promise<string> {
  const dir = join(base, folder)
  await mkdir(dir, { recursive: true })
  const p = join(dir, 'SKILL.md')
  await writeFile(p, md, 'utf8')
  return p
}

const apiFor = (g: string): SkillsApi => ({
  list: (c) => listSkills(g, c),
  read: (name, c, max) => readSkill(name, g, c, max)
})

const ctx = (over: Partial<ToolContext> = {}): ToolContext => ({
  cwd,
  commandTimeoutSec: 10,
  maxOutputLines: 120,
  verifyCommand: null,
  signal: new AbortController().signal,
  ...over
})

describe('parseSkillHead', () => {
  it('liest lose Kopfzeilen (name:/description:) und trennt die Anleitung ab', () => {
    const h = parseSkillHead('name: Rust-Build\ndescription:  Baut und testet   Rust-Projekte.\n\n# Schritte\n1. cargo build\n', 'ordner')
    expect(h.name).toBe('rust-build')
    expect(h.description).toBe('Baut und testet Rust-Projekte.')
    expect(h.body).toBe('# Schritte\n1. cargo build')
  })

  it('liest YAML-Front-Matter (---), auch mit Anfuehrungszeichen und CRLF', () => {
    const h = parseSkillHead('---\r\nname: "deploy"\r\ndescription: \'Veröffentlicht die App\'\r\nversion: 2\r\n---\r\n\r\nAnleitung hier\r\n', 'ordner')
    expect(h.name).toBe('deploy')
    expect(h.description).toBe('Veröffentlicht die App')
    expect(h.body).toBe('Anleitung hier')
  })

  it('nimmt den Ordnernamen, wenn name fehlt oder ungueltig ist; ohne Kopf bleibt alles Anleitung', () => {
    expect(parseSkillHead('description: nur Beschreibung\n# Text', 'mein-skill').name).toBe('mein-skill')
    expect(parseSkillHead('name: Hat Leerzeichen!\n# Text', 'ordner').name).toBe('ordner')
    const ohne = parseSkillHead('# Nur Markdown\nZeile 2', 'ordner')
    expect(ohne.name).toBe('ordner')
    expect(ohne.description).toBe('')
    expect(ohne.body).toBe('# Nur Markdown\nZeile 2')
  })

  it('bricht Front-Matter ohne schliessendes --- nicht ab, sondern behandelt alles als Anleitung', () => {
    const h = parseSkillHead('---\nname: kaputt\nkein Ende', 'ordner')
    expect(h.name).toBe('ordner')
    expect(h.body).toContain('name: kaputt')
  })
})

describe('listSkills / readSkill', () => {
  it('findet globale und Projekt-Skills; Projekt gewinnt bei gleichem Namen', async () => {
    await writeSkill(globalDir, 'alpha', 'name: alpha\ndescription: global alpha\n\nGlobal-Anleitung')
    await writeSkill(globalDir, 'beta', 'description: nur global\n\nBeta')
    const projPath = await writeSkill(projectSkillsDir(cwd), 'alpha', '---\nname: alpha\ndescription: projekt alpha\n---\nProjekt-Anleitung')
    const list = listSkills(globalDir, cwd)
    expect(list.map((s) => s.name)).toEqual(['alpha', 'beta'])
    const alpha = list.find((s) => s.name === 'alpha')!
    expect(alpha.scope).toBe('project')
    expect(alpha.description).toBe('projekt alpha')
    expect(alpha.path).toBe(projPath)
    expect(list.find((s) => s.name === 'beta')!.scope).toBe('global')
    expect(readSkill('alpha', globalDir, cwd)).toBe('Projekt-Anleitung')
    expect(readSkill('ALPHA', globalDir, cwd)).toBe('Projekt-Anleitung')
    expect(readSkill('beta', globalDir, cwd)).toBe('Beta')
    expect(readSkill('gamma', globalDir, cwd)).toBeNull()
  })

  it('ueberspringt Ordner mit ungueltigem Namen (Leerzeichen, Umlaute, Grossbuchstaben) – Liste und Lookup stimmen ueberein', async () => {
    await writeSkill(globalDir, 'alpha', 'name: alpha\ndescription: ok\n\nA')
    await writeSkill(globalDir, 'Mein Skill', 'description: Leerzeichen im Ordnernamen\n\nB')
    await writeSkill(globalDir, 'über', 'description: Umlaut\n\nC')
    await writeSkill(globalDir, 'Gross', 'name: Hat Leerzeichen!\n\nD')
    const list = listSkills(globalDir, cwd)
    // 'Gross' wird zu 'gross' normalisiert (gueltig, ladbar); 'Mein Skill' und 'über' entfallen ganz
    expect(list.map((s) => s.name)).toEqual(['alpha', 'gross'])
    expect(readSkill('gross', globalDir, cwd)).toBe('D')
    expect(blockFromList(list)).not.toContain('mein skill')
    for (const s of list) expect(readSkill(s.name, globalDir, cwd)).not.toBeNull()
    expect(readSkill('mein skill', globalDir, cwd)).toBeNull()
    // Steht ein gueltiger Kopf-Name drin, zaehlt der Ordnername nicht
    await writeSkill(globalDir, 'Anderer Ordner', 'name: delta\ndescription: Kopf-Name gilt\n\nE')
    expect(listSkills(globalDir, cwd).map((s) => s.name)).toEqual(['alpha', 'delta', 'gross'])
    expect(readSkill('delta', globalDir, cwd)).toBe('E')
  })

  it('ignoriert Ordner ohne SKILL.md und fehlende Verzeichnisse, wirft nie', async () => {
    await mkdir(join(globalDir, 'leer'), { recursive: true })
    await writeFile(join(globalDir, 'datei.txt'), 'x', 'utf8')
    expect(listSkills(globalDir, cwd)).toEqual([])
    expect(listSkills(join(root, 'gibt-es-nicht'), join(root, 'auch-nicht'))).toEqual([])
    expect(listSkills(globalDir, '')).toEqual([])
    expect(readSkill('x', join(root, 'nix'), '')).toBeNull()
  })

  it('kuerzt die Anleitung auf maxChars mit Hinweis', async () => {
    const lang = Array.from({ length: 400 }, (_, i) => `Zeile ${i} mit etwas Text, damit es lang wird.`).join('\n')
    await writeSkill(globalDir, 'lang', `name: lang\ndescription: lang\n\n${lang}`)
    const out = readSkill('lang', globalDir, cwd, 1000)!
    expect(out.length).toBeLessThan(1000 + 200)
    expect(out).toContain('gekürzt auf 1000 Zeichen')
    expect(out.startsWith('Zeile 0 mit')).toBe(true)
    // Standardgrenze (SKILL_MAX_CHARS) greift auch ohne Angabe; kurze Texte bleiben unveraendert
    expect(readSkill('lang', globalDir, cwd)).toContain(`gekürzt auf ${SKILL_MAX_CHARS} Zeichen`)
    expect(readSkill('lang', globalDir, cwd, lang.length)).toBe(lang)
    expect(truncateSkill('kurz', 10)).toBe('kurz')
    expect(truncateSkill('a'.repeat(SKILL_MAX_CHARS + 5), SKILL_MAX_CHARS)).toContain(`gekürzt auf ${SKILL_MAX_CHARS} Zeichen`)
  })
})

describe('ensureExampleSkill', () => {
  it('legt den Ordner und beispiel/SKILL.md an, aber nur wenn noch kein Skill existiert', async () => {
    const g = join(root, 'neu', 'skills')
    const p = ensureExampleSkill(g)
    expect(p).toBe(join(g, EXAMPLE_SKILL_NAME, 'SKILL.md'))
    expect(existsSync(p!)).toBe(true)
    expect(await readFile(p!, 'utf8')).toBe(EXAMPLE_SKILL)
    const head = parseSkillHead(EXAMPLE_SKILL, 'x')
    expect(head.name).toBe('beispiel')
    expect(head.description).toMatch(/Vorlage/)
    expect(listSkills(g, '')).toEqual([expect.objectContaining({ name: 'beispiel', scope: 'global' })])
    // zweiter Aufruf: nichts Neues
    expect(ensureExampleSkill(g)).toBeNull()
    // Ordner mit eigenem Skill: kein Beispiel
    await writeSkill(globalDir, 'eigener', 'name: eigener\ndescription: d\n\nText')
    expect(ensureExampleSkill(globalDir)).toBeNull()
    expect(existsSync(join(globalDir, EXAMPLE_SKILL_NAME))).toBe(false)
  })
})

describe('skillsPromptBlock', () => {
  it('liefert die Liste im vereinbarten Format, leer ohne Skills, wirft nie', async () => {
    expect(blockFromList([])).toBe('')
    expect(skillsPromptBlock({ cwd })).toBe('')
    await writeSkill(globalDir, 'alpha', 'name: alpha\ndescription: Macht A\n\nA')
    await writeSkill(projectSkillsDir(cwd), 'zeta', 'name: zeta\n\nZ')
    const block = skillsPromptBlock({ skills: apiFor(globalDir), cwd })
    expect(block.startsWith('Verfügbare Skills (use_skill <name>):\n- alpha: Macht A\n- zeta: (ohne Beschreibung)')).toBe(true)
    const kaputt: SkillsApi = { list: () => { throw new Error('boom') }, read: () => null }
    expect(skillsPromptBlock({ skills: kaputt, cwd })).toBe('')
  })
})

describe('use_skill', () => {
  it('liefert die Anleitung eines bekannten Skills', async () => {
    await writeSkill(globalDir, 'alpha', 'name: alpha\ndescription: Macht A\n\n# Alpha\nSchritt 1')
    const r = await useSkillTool.run({ name: 'alpha' }, ctx({ skills: apiFor(globalDir) }))
    expect(r.ok).toBe(true)
    expect(r.output).toBe('# Skill: alpha\n\n# Alpha\nSchritt 1')
  })

  it('nennt bei unbekanntem Skill die bekannten Namen; ohne Skills-API Hinweis', async () => {
    await writeSkill(globalDir, 'alpha', 'name: alpha\ndescription: A\n\nA')
    await writeSkill(projectSkillsDir(cwd), 'beta', 'name: beta\ndescription: B\n\nB')
    const r = await useSkillTool.run({ name: 'gamma' }, ctx({ skills: apiFor(globalDir) }))
    expect(r.ok).toBe(false)
    expect(r.output).toContain('Unbekannter Skill "gamma"')
    expect(r.output).toContain('Bekannte Skills: alpha, beta')
    const leer = await useSkillTool.run({ name: 'x' }, ctx({ skills: apiFor(join(root, 'nix')), cwd: join(root, 'kein-projekt') }))
    expect(leer.ok).toBe(false)
    expect(leer.output).toContain('keine Skills angelegt')
    const ohneApi = await useSkillTool.run({ name: 'alpha' }, ctx())
    expect(ohneApi.ok).toBe(false)
    expect(ohneApi.output).toContain('keine Skills verfügbar')
    const ohneName = await useSkillTool.run({}, ctx({ skills: apiFor(globalDir) }))
    expect(ohneName.ok).toBe(false)
    expect(ohneName.output).toContain('Bekannte Skills: alpha, beta')
  })
})
