// Welle 6 (CORE-C): Referenzdateien anhaengen - readAttachments (rein, ohne Electron) und Formatierung in der Nutzer-Nachricht.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'
import { readAttachments, readAttachment, BINARY_NOTICE, NO_VISION_NOTICE } from '../src/main/attachments'
import { ForgeAgent } from '@core/index'
import { attachmentLang, attachmentFence, userInputWithAttachments } from '@core/agent'
import { ATTACHMENT_MAX_CHARS, ATTACHMENT_MAX_FILES, type RunEvent, type RunOptions, type ChatMessage } from '@core/types'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-att-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('readAttachments', () => {
  it('liest Textdateien als UTF-8, name = Dateiname, chars = Laenge', async () => {
    const p = join(dir, 'api.h')
    await writeFile(p, 'VkResult vkCreateDevice(); // Grüße\n', 'utf8')
    const [a] = readAttachments([p])
    expect(a.path).toBe(p)
    expect(a.name).toBe('api.h')
    expect(a.content).toBe('VkResult vkCreateDevice(); // Grüße\n')
    expect(a.truncated).toBe(false)
    expect(a.chars).toBe(a.content.length)
  })

  it('kuerzt auf ATTACHMENT_MAX_CHARS und setzt truncated, chars = Originallaenge', async () => {
    const p = join(dir, 'gross.txt')
    const text = 'x'.repeat(ATTACHMENT_MAX_CHARS + 5000)
    await writeFile(p, text, 'utf8')
    const [a] = readAttachments([p])
    expect(a.truncated).toBe(true)
    expect(a.content.length).toBe(ATTACHMENT_MAX_CHARS)
    expect(a.chars).toBe(text.length)
  })

  it('lehnt Binaerdateien ab: nach Endung (.png) und nach NUL-Byte (ohne Endung)', async () => {
    const png = join(dir, 'bild.png')
    await writeFile(png, 'kein echtes bild, aber endung zaehlt')
    const nul = join(dir, 'daten.dat')
    await writeFile(nul, Buffer.from([0x41, 0x42, 0x00, 0x43]))
    const [a, b] = readAttachments([png, nul])
    expect(a.content).toBe(BINARY_NOTICE)
    expect(a.chars).toBe(0)
    expect(a.truncated).toBe(false)
    expect(b.content).toBe(BINARY_NOTICE)
    expect(b.chars).toBe(0)
    // Grossschreibung der Endung zaehlt ebenfalls
    const exe = join(dir, 'PROG.EXE')
    await writeFile(exe, 'MZ')
    expect(readAttachment(exe).content).toBe(BINARY_NOTICE)
  })

  it('Welle 31: Bilder - Modell ohne Bildverstaendnis lehnt weiter ab, faehiges Modell nimmt sie an (gespeichert, kein Text)', async () => {
    const png = join(dir, 'bild.png')
    const head = Buffer.alloc(40)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0)
    head.write('IHDR', 12, 'ascii')
    head.writeUInt32BE(64, 16)
    head.writeUInt32BE(32, 20)
    await writeFile(png, head)
    const data = join(dir, 'daten')
    const [off] = readAttachments([png], { visionOk: false, dataDir: data })
    expect(off.content).toBe(NO_VISION_NOTICE)
    expect(off.image).toBeUndefined()
    const [on] = readAttachments([png], { visionOk: true, dataDir: data })
    expect(on.image).toMatchObject({ name: 'bild.png', mime: 'image/png', w: 64, h: 32 })
    expect(on.content).toBe('')
    // getarntes Nicht-Bild mit .png-Endung: Fehlertext statt Anhang
    const fake = join(dir, 'falsch.png')
    await writeFile(fake, 'kein echtes bild')
    expect(readAttachments([fake], { visionOk: true, dataDir: data })[0].content).toMatch(/Kein unterstütztes Bild/)
  })

  it('nimmt hoechstens ATTACHMENT_MAX_FILES (8) Dateien', async () => {
    const paths: string[] = []
    for (let i = 0; i < 10; i++) {
      const p = join(dir, `f${i}.txt`)
      await writeFile(p, `datei ${i}`)
      paths.push(p)
    }
    const list = readAttachments(paths)
    expect(list).toHaveLength(ATTACHMENT_MAX_FILES)
    expect(list.map((a) => a.name)).toEqual(paths.slice(0, 8).map((_, i) => `f${i}.txt`))
  })

  it('fehlende Datei und Ordner -> Fehlertext als content, chars 0', async () => {
    const missing = join(dir, 'gibts-nicht.md')
    const folder = join(dir, 'ordner')
    await mkdir(folder)
    const [a, b] = readAttachments([missing, folder])
    expect(a.name).toBe('gibts-nicht.md')
    expect(a.content).toContain('Datei nicht gefunden')
    expect(a.content).toContain(missing)
    expect(a.chars).toBe(0)
    expect(a.truncated).toBe(false)
    expect(b.content).toContain('Ordner')
    expect(b.chars).toBe(0)
  })

  it('leere Liste -> leeres Ergebnis', () => {
    expect(readAttachments([])).toEqual([])
  })
})

describe('Formatierung der Nutzer-Nachricht', () => {
  it('Sprache nach Endung, unbekannt = leer', () => {
    expect(attachmentLang('api.h')).toBe('c')
    expect(attachmentLang('main.CPP')).toBe('cpp')
    expect(attachmentLang('x.py')).toBe('python')
    expect(attachmentLang('README')).toBe('')
    expect(attachmentLang('a.unbekannt')).toBe('')
  })

  it('haengt jeden Anhang als [Anhang: name] + Code-Block an, mit Kuerzungs-Hinweis', () => {
    const out = userInputWithAttachments('Frage?', [
      { path: '/x/api.h', name: 'api.h', content: 'int f();', truncated: false, chars: 8 },
      { path: '/x/doc.md', name: 'doc.md', content: 'abc', truncated: true, chars: 99999 }
    ])
    expect(out).toBe('Frage?\n\n[Anhang: api.h]\n```c\nint f();\n```\n\n[Anhang: doc.md] (gekürzt auf 3 Zeichen)\n```markdown\nabc\n```')
    expect(userInputWithAttachments('Frage?', [])).toBe('Frage?')
    expect(userInputWithAttachments('Frage?')).toBe('Frage?')
  })

  it('waehlt einen laengeren Zaun, wenn der Anhang selbst ```-Bloecke enthaelt (Markdown-Doku)', () => {
    expect(attachmentFence('int x;')).toBe('```')
    expect(attachmentFence('a\n```c\nint x;\n```\nb')).toBe('````')
    expect(attachmentFence('a\n`````\nb')).toBe('``````')
    const md = 'Intro\n```c\nint x;\n```\nEnde'
    const out = userInputWithAttachments('Frage?', [{ path: '/x/doc.md', name: 'doc.md', content: md, truncated: false, chars: md.length }])
    expect(out).toBe('Frage?\n\n[Anhang: doc.md]\n````markdown\n' + md + '\n````')
    // Der Block wird nicht vorzeitig geschlossen: nur die beiden 4er-Zaeune begrenzen ihn
    expect(out.split('\n').filter((l) => /^````/.test(l))).toEqual(['````markdown', '````'])
  })
})

describe('Agent mit Anhang (Mock-Server)', () => {
  let srv: MockServer
  let cwd: string
  afterEach(async () => {
    await srv?.close()
    if (cwd) await rm(cwd, { recursive: true, force: true })
  })

  async function run(script: MockTurn[], over: Partial<RunOptions>): Promise<{ events: RunEvent[]; done: Promise<void> }> {
    cwd = await mkdtemp(join(tmpdir(), 'forge-att-agent-'))
    srv = await startMockServer(script)
    const agent = new ForgeAgent()
    const events: RunEvent[] = []
    const opts: RunOptions = {
      runId: 'run-att',
      sessionId: 's1',
      cwd,
      mode: 'auto',
      messages: [],
      userInput: 'Erklär mir die API.',
      maxToolRounds: 5,
      commandTimeoutSec: 10,
      maxOutputLines: 120,
      compressThresholdPct: 40,
      verifyCommand: 'node -e "process.exit(0)"',
      ...over,
      model: { baseUrl: srv.url, apiKey: 'local', model: 'Qwen3.8-27B-lokal', contextWindow: 98304, temperature: 0.2, maxTokens: 512 }
    }
    const done = agent.startRun(opts, (e) => events.push(e))
    return { events, done }
  }

  it('Request-Body enthaelt [Anhang: api.h]; message-Event der Nutzer-Nachricht traegt attachments: ["api.h"]', async () => {
    const p = join(dir, 'api.h')
    await writeFile(p, 'VkResult vkCreateDevice(VkPhysicalDevice d);\n', 'utf8')
    const attachments = readAttachments([p])
    const { events, done } = await run([{ content: 'vkCreateDevice legt ein Gerät an.' }], { attachments })
    await done
    // 1. Request: letzte Nachricht ist die Nutzer-Nachricht mit Anhang
    const req = srv.requests[0].body.messages!
    const user = req.at(-1) as { role: string; content: string }
    expect(user.role).toBe('user')
    expect(user.content).toContain('Erklär mir die API.')
    expect(user.content).toContain('[Anhang: api.h]')
    expect(user.content).toContain('```c\nVkResult vkCreateDevice(VkPhysicalDevice d);\n\n```')
    // Ereignis: Nutzer-Nachricht traegt nur die Namen (Anzeige), content den vollen Text (Verlauf)
    const userEv = events.find((e) => e.type === 'message' && e.message.role === 'user') as { message: ChatMessage } | undefined
    expect(userEv).toBeDefined()
    expect(userEv!.message.attachments).toEqual(['api.h'])
    expect(userEv!.message.content).toContain('[Anhang: api.h]')
    // Token-Schaetzung umfasst den Anhang (groesser als die reine Eingabe)
    expect(userEv!.message.tokens!).toBeGreaterThan(5)
    const d = events.find((e) => e.type === 'done') as Extract<RunEvent, { type: 'done' }> | undefined
    expect(d?.status).toBe('success')
  })

  it('ohne Anhang: kein attachments-Feld auf der Nutzer-Nachricht', async () => {
    const { events, done } = await run([{ content: 'Hallo.' }], {})
    await done
    const userEv = events.find((e) => e.type === 'message' && e.message.role === 'user') as { message: ChatMessage }
    expect(userEv.message.attachments).toBeUndefined()
    // Nutzer-Text vorn; "Erklär" ergibt einen unsichtbaren Harness-Hinweis (Absicht erklären), keinen Anhang
    expect(userEv.message.content.startsWith('Erklär mir die API.\n\n[Harness] Erkannte Stichwörter:')).toBe(true)
    expect(userEv.message.content).not.toContain('[Anhang:')
    expect(userEv.message.directives).toEqual(['erklären'])
  })
})
