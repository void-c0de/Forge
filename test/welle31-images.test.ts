// Welle 31 Teil 2: Bilder nur bei Modellen mit Bildverstaendnis. Nur erfundene Testdaten (kuenstliche Bild-Koepfe), Modell = Mock-Server.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile, readFile, readdir, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForgeAgent, steerMessage, userInputWithAttachments } from '../src/core/agent'
import { chatCompletion, requestSegments, toOpenAiMessages, IMAGE_SKIPPED } from '../src/core/llm/openai-client'
import { setImageLoader } from '../src/core/llm/images'
import { fetchEngineInfo, parseEngineCmd, resetEngineRegistry, visionCapable, visionFromProps } from '../src/core/llm/engine'
import { resetKvRegistry } from '../src/core/llm/kvcache'
import { dropToolOutputs } from '../src/core/context/compressor'
import { estimateMessageTokens } from '../src/core/context/tokens'
import { MemoryStore } from '../src/core/memory/store'
import { cleanupImages, imageSize, readStoredImage, referencedImageFiles, sniffImage, storeImageBytes, storeImageFile, type ImageResizer } from '../src/main/images'
import { readAttachments, NO_VISION_NOTICE, saveClipboardImage, imagePreviewUrl } from '../src/main/attachments'
import { planDrop, isSendableImage, NO_VISION_REASON } from '../src/renderer/src/lib/dropfiles'
import { planPaste } from '../src/renderer/src/components/Composer'
import { estimateImageTokens, IMAGE_MAX_BYTES, ModelConfigSchema, type ChatImage, type ChatMessage, type ModelConfig, type RunEvent, type RunOptions } from '../src/core/types'
import { startMockServer, type MockServer, type MockTurn } from './mock-server'

let srv: MockServer | null = null
let dir = ''
let data = ''
let cwd = ''
let n = 0
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'forge-w31i-'))
  data = join(dir, 'daten')
  cwd = join(dir, 'projekt')
  await mkdir(data, { recursive: true })
  await mkdir(cwd, { recursive: true })
  await writeFile(join(cwd, 'a.txt'), 'eins\n')
  setImageLoader((file) => readStoredImage(data, file))
  resetKvRegistry()
  resetEngineRegistry()
})
afterEach(async () => {
  setImageLoader(null)
  await srv?.close()
  srv = null
  await rm(dir, { recursive: true, force: true })
})

/** Kuenstlicher PNG-Kopf (Signatur + IHDR mit Breite/Hoehe) - kein echtes Bild, reicht fuer Pruefung und Groesse. */
function fakePng(w: number, h: number, fill = 0): Buffer {
  const b = Buffer.alloc(64, fill)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
  b.writeUInt32BE(13, 8)
  b.write('IHDR', 12, 'ascii')
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  return b
}
function fakeGif(w: number, h: number): Buffer {
  const b = Buffer.alloc(32)
  b.write('GIF89a', 0, 'ascii')
  b.writeUInt16LE(w, 6)
  b.writeUInt16LE(h, 8)
  return b
}
const cfg = (url: string, over: Partial<ModelConfig> = {}): ModelConfig => ({ baseUrl: url, apiKey: 'local', model: 'Qwen4-35B-A3B', contextWindow: 98304, temperature: 0, maxTokens: 512, ...over })
const json = (x: unknown): string => JSON.stringify(x)
const F = (t = 'erledigt'): MockTurn => ({ content: `## Fertig\n- ${t}` })
function baseOpts(url: string, over: Partial<RunOptions> = {}): RunOptions {
  return { runId: `w31i-${++n}`, sessionId: 's31i', cwd, mode: 'auto', messages: [], userInput: 'Was zeigt das Bild?', maxToolRounds: 20, commandTimeoutSec: 10, maxOutputLines: 60, verifyCommand: 'node -e "process.exit(0)"', model: cfg(url), ...over }
}
async function runWith(agent: ForgeAgent, o: RunOptions): Promise<RunEvent[]> {
  const ev: RunEvent[] = []
  await agent.startRun(o, (e) => ev.push(e))
  return ev
}
const msgsOf = (ev: RunEvent[]): ChatMessage[] => ev.filter((e) => e.type === 'message').map((e) => (e as { message: ChatMessage }).message)

describe('Speichern', () => {
  it('Magic-Bytes, Groesse aus dem Kopf, gleiche Bytes = gleiche Datei <sha>.<ext>', () => {
    expect(sniffImage(fakePng(10, 10))?.ext).toBe('png')
    expect(sniffImage(fakeGif(4, 4))?.mime).toBe('image/gif')
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe('jpg')
    expect(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'binary'))?.ext).toBe('webp')
    expect(sniffImage(Buffer.from('kein bild'))).toBeNull()
    expect(imageSize(fakePng(800, 600), 'png')).toEqual({ w: 800, h: 600 })
    const a = storeImageBytes(data, fakePng(800, 600), 'foto.png', null)
    const b = storeImageBytes(data, fakePng(800, 600), 'nochmal.png', null)
    expect(a.file).toMatch(/^[0-9a-f]{64}\.png$/)
    expect(b.file).toBe(a.file)
    expect(a).toMatchObject({ name: 'foto.png', mime: 'image/png', w: 800, h: 600, tokens: estimateImageTokens(800, 600) })
    expect(existsSync(join(data, 'attachments', a.file))).toBe(true)
    expect(estimateImageTokens(800, 600)).toBe(Math.ceil(800 / 28) * Math.ceil(600 / 28))
    expect(estimateImageTokens()).toBe(1024)
  })
  it('lehnt Nicht-Bilder (Endung egal) und Dateien ueber 10 MB ab', async () => {
    expect(() => storeImageBytes(data, Buffer.from('<svg/> getarnt'), 'x.png', null)).toThrow(/Kein unterstütztes Bild/)
    expect(() => storeImageBytes(data, Buffer.alloc(IMAGE_MAX_BYTES + 1), 'gross.png', null)).toThrow(/zu groß/)
    const p = join(dir, 'gross.png')
    await writeFile(p, Buffer.alloc(IMAGE_MAX_BYTES + 10))
    expect(() => storeImageFile(data, p, null)).toThrow(/zu groß/)
  })
  it('verkleinert grosse png/jpg (nativeImage gemockt) auf hoechstens 1568 px, gif bleibt unveraendert', () => {
    const calls: { ext: string; max: number }[] = []
    const resizer: ImageResizer = { resize: (_b, ext, max) => { calls.push({ ext, max }); return fakePng(1568, 1176, 7) } }
    const big = storeImageBytes(data, fakePng(4000, 3000), 'riesig.png', resizer)
    expect(calls).toEqual([{ ext: 'png', max: 1568 }])
    expect(big).toMatchObject({ w: 1568, h: 1176 })
    const small = storeImageBytes(data, fakePng(400, 300), 'klein.png', resizer)
    expect(calls.length).toBe(1) // klein: kein Aufruf
    expect(small.w).toBe(400)
    const gif = storeImageBytes(data, fakeGif(5000, 4000), 'anim.gif', resizer)
    expect(calls.length).toBe(1)
    expect(gif).toMatchObject({ mime: 'image/gif', w: 5000, h: 4000 })
  })
  it('Zwischenablage: base64 -> Datei-Referenz + Pfad; Vorschau als data:-URL', async () => {
    const r = await saveClipboardImage(data, { name: 'image.png', base64: fakePng(20, 10).toString('base64') }, null)
    expect(r.path).toBe(join(data, 'attachments', r.image.file))
    expect(imagePreviewUrl(data, { file: r.image.file })).toMatch(/^data:image\/png;base64,/)
    expect(imagePreviewUrl(data, { file: '../settings.json' })).toBeNull()
    await expect(saveClipboardImage(data, { base64: Buffer.from('text').toString('base64') }, null)).rejects.toThrow(/Kein unterstütztes Bild/)
  })
})

describe('Anhaengen (Main) und Nachricht', () => {
  it('readAttachments: Bild bei faehigem Modell gespeichert, sonst Hinweis wie bisher; Bild geht nicht als Text in die Nachricht', async () => {
    const p = join(dir, 'screenshot.png')
    await writeFile(p, fakePng(100, 50))
    const [on] = readAttachments([p], { visionOk: true, dataDir: data })
    expect(on.image?.file).toMatch(/\.png$/)
    expect(on.content).toBe('')
    const [off] = readAttachments([p], { visionOk: false, dataDir: data })
    expect(off.image).toBeUndefined()
    expect(off.content).toBe(NO_VISION_NOTICE)
    expect(userInputWithAttachments('Frage', [on])).toBe('Frage')
    const steer = steerMessage({ id: 's', text: 'Und das hier?', attachments: [on] })
    expect(steer.images?.[0].file).toBe(on.image!.file)
    expect(steer.attachments).toBeUndefined()
  })
})

describe('Senden', () => {
  const img = (): ChatImage => storeImageBytes(data, fakePng(56, 28), 'bild.png', null)
  it('faehiges Modell: content-Array mit data:-URL; nicht faehig: Text mit Platzhalter', async () => {
    const im = img()
    const msgs: ChatMessage[] = [{ role: 'user', content: 'Was ist das?', createdAt: 1, images: [im] }]
    srv = await startMockServer([{ content: 'Ein Testbild.' }, { content: 'ok' }])
    await chatCompletion({ model: cfg(srv.url, { visionOk: true }), messages: msgs })
    const c = (srv.requests[0].body.messages as { content: unknown }[])[0].content as { type: string; text?: string; image_url?: { url: string } }[]
    expect(c[0]).toEqual({ type: 'text', text: 'Was ist das?' })
    expect(c[1].type).toBe('image_url')
    expect(c[1].image_url!.url).toBe(`data:image/png;base64,${fakePng(56, 28).toString('base64')}`)
    expect(srv.requests[0].images).toBe(1)
    await chatCompletion({ model: cfg(srv.url, { model: 'Qwen3.8-27B-lokal' }), messages: msgs })
    expect((srv.requests[1].body.messages as { content: unknown }[])[0].content).toBe('Was ist das?\n\n[Bild: bild.png – nicht gesendet, Modell ohne Bildverständnis]')
    expect(srv.requests[1].images).toBe(0)
    // noImages (Lernen, Pruefer, Kritiker): Platzhalter
    expect(json(toOpenAiMessages(msgs, { vision: true, noImages: true }))).toContain(IMAGE_SKIPPED)
  })

  it('KV-Hash nutzt die Bild-sha (kein base64) und bleibt ueber Runden stabil', () => {
    const im = img()
    const m1: ChatMessage[] = [{ role: 'system', content: 'S', createdAt: 0 }, { role: 'user', content: 'Bild?', createdAt: 1, images: [im] }]
    const m2: ChatMessage[] = [...m1, { role: 'assistant', content: 'Ein Bild.', createdAt: 2 }, { role: 'user', content: 'Danke.', createdAt: 3 }]
    const model = cfg('http://127.0.0.1:9', { visionOk: true })
    const hashMsgs = toOpenAiMessages(m1, { vision: true, hashOnly: true })
    expect(json(hashMsgs)).toContain(`forge-image:${im.file}`)
    expect(json(hashMsgs)).not.toContain('base64')
    const s1 = requestSegments({ model, messages: m1 })
    const s2 = requestSegments({ model, messages: m2 })
    expect(s2.slice(0, s1.length).map((x) => x.hash)).toEqual(s1.map((x) => x.hash))
    expect(requestSegments({ model, messages: m1 }).map((x) => x.hash)).toEqual(s1.map((x) => x.hash))
  })

  it('Tokens: jedes Bild zaehlt mit seiner Schaetzung', () => {
    const im = img()
    const base: ChatMessage = { role: 'user', content: 'x', createdAt: 1 }
    expect(estimateMessageTokens({ ...base, images: [im] }) - estimateMessageTokens(base)).toBe(im.tokens)
    expect(estimateMessageTokens({ ...base, images: [im], imagesDropped: true })).toBe(estimateMessageTokens(base))
  })
})

describe('Agent-Lauf mit Bild', () => {
  it('Nutzer-Nachricht traegt images (kein base64 in der Session), Request mit image_url; der Kritiker setzt den Verlauf mit denselben Bildern fort (Welle 85: kein Lernaufruf mehr)', async () => {
    const memDir = await mkdtemp(join(tmpdir(), 'forge-w31i-mem-'))
    try {
      const p = join(dir, 'skizze.png')
      await writeFile(p, fakePng(280, 140))
      const attachments = readAttachments([p], { visionOk: true, dataDir: data })
      const write = { toolCalls: [{ name: 'write_file', arguments: { path: 'a.txt', content: 'eins\nzwei\n' } }] }
      srv = await startMockServer([write, { toolCalls: [{ name: 'verify', arguments: {} }] }, F(), { content: 'OK – passt.' }, F('nach Kritik')])
      const ev = await runWith(new ForgeAgent(), baseOpts(srv.url, { attachments, criticReview: true, memory: new MemoryStore(() => memDir), userInput: 'Setze die Skizze in a.txt um.', model: cfg(srv.url, { visionOk: true }) }))
      const user = msgsOf(ev).find((m) => m.role === 'user')!
      expect(user.images?.[0]).toMatchObject({ name: 'skizze.png', w: 280, h: 140 })
      expect(user.attachments ?? []).not.toContain('skizze.png') // Bild kein Text-Anhang-Chip
      const sessionJson = json(msgsOf(ev))
      expect(sessionJson).not.toContain('base64')
      expect(sessionJson).not.toContain(fakePng(280, 140).toString('base64'))
      const kind = (r: { body: Record<string, unknown> }): string => {
        const s = json(r.body.messages)
        return s.includes('[Harness] Kritiker-Runde') ? 'kritiker' : s.includes('[Harness] Lernspeicher') ? 'lernen' : 'lauf'
      }
      const kinds = srv.requests.map(kind)
      expect(kinds).toEqual(expect.arrayContaining(['lauf', 'kritiker']))
      expect(kinds).not.toContain('lernen')
      // Welle 69: ein Platzhalter statt des Bildes aenderte den Verlauf vorne -> der Server las den ganzen Chat neu ein (KV-Cache).
      const bildNachricht = (r: { body: Record<string, unknown> }): string => json((r.body.messages as { content: unknown }[]).find((m) => json(m.content).includes('image_url')))
      for (const r of srv.requests) {
        expect(r.images).toBe(1)
        expect(json(r.body.messages)).not.toContain(IMAGE_SKIPPED)
        expect(bildNachricht(r)).toBe(bildNachricht(srv.requests[0]))
      }
    } finally {
      await rm(memDir, { recursive: true, force: true })
    }
  })
})

describe('Kompression', () => {
  it('ersetzt Bilder vor den letzten 4 Runden durch Platzhalter, behaelt die im tail; images bleibt fuer die Anzeige', () => {
    const im = storeImageBytes(data, fakePng(28, 28), 'alt.png', null)
    const im2 = storeImageBytes(data, fakePng(56, 56), 'neu.png', null)
    const msgs: ChatMessage[] = [{ role: 'user', content: 'Altes Bild', createdAt: 0, images: [im] }]
    for (let i = 0; i < 6; i++) {
      msgs.push({ role: 'assistant', content: '', createdAt: 1, toolCalls: [{ id: `c${i}`, name: 'read_file', arguments: { path: 'a.txt' } }] })
      msgs.push({ role: 'tool', content: 'a.txt (Zeilen 1-1 von 1)\n1|eins', toolCallId: `c${i}`, createdAt: 1 })
      if (i === 4) msgs.push({ role: 'user', content: 'Neues Bild', createdAt: 2, images: [im2] })
    }
    const out = dropToolOutputs(msgs)
    expect(out[0].content).toBe('Altes Bild\n\n[Bild: alt.png – beim Komprimieren entfernt]')
    expect(out[0].imagesDropped).toBe(true)
    expect(out[0].images?.[0].file).toBe(im.file) // Datei bleibt referenziert, die Anzeige zeigt sie weiter
    const neu = out.find((m) => m.content === 'Neues Bild')!
    expect(neu.images?.[0].file).toBe(im2.file)
    expect(neu.imagesDropped).toBeUndefined()
    const sent = toOpenAiMessages(out, { vision: true }) as { content: unknown }[]
    expect(typeof sent[0].content).toBe('string')
    expect(json(sent)).toContain('image_url') // das neue Bild bleibt im Request
    expect(dropToolOutputs(out)[0]).toEqual(out[0]) // zweite Kompression aendert nichts mehr
  })
})

describe('Aufraeumen und Faehigkeit', () => {
  it('loescht nur Bilder, auf die keine Sitzung mehr verweist', async () => {
    const a = storeImageBytes(data, fakePng(10, 10), 'a.png', null)
    const b = storeImageBytes(data, fakePng(20, 20), 'b.png', null)
    await writeFile(join(data, 'attachments', 'fremd.txt'), 'bleibt')
    const ref = referencedImageFiles([json({ messages: [{ images: [a] }] })])
    expect(cleanupImages(data, ref)).toEqual([b.file])
    expect((await readdir(join(data, 'attachments'))).sort()).toEqual([a.file, 'fremd.txt'].sort())
  })
  it('Bildverstaendnis aus /props (modalities.vision) bzw. --mmproj; Einstellung hat Vorrang', async () => {
    expect(visionFromProps({ modalities: { vision: true } })).toBe(true)
    expect(visionFromProps({})).toBeUndefined()
    expect(parseEngineCmd('llama-server -m q.gguf --mmproj mm.gguf').mmproj).toBe(true)
    expect(parseEngineCmd('llama-server -m q.gguf').mmproj).toBeUndefined()
    expect(visionCapable('auto', { vision: true })).toBe(true)
    expect(visionCapable('auto', undefined)).toBe(false)
    expect(visionCapable('off', { vision: true })).toBe(false)
    expect(visionCapable('on', undefined)).toBe(true)
    expect(ModelConfigSchema.parse({}).vision).toBe('auto')
    srv = await startMockServer([])
    srv.setEngine({ running: { running: [{ model: 'Qwen4-35B-A3B', state: 'ready', cmd: 'llama-server --mmproj x.gguf' }] }, upstream: true, vision: false })
    expect((await fetchEngineInfo(cfg(srv.url)))?.vision).toBe(false) // /props gilt vor dem Startbefehl
    srv.setEngine({ running: { running: [{ model: 'Qwen3.8-27B-lokal', state: 'ready', cmd: 'llama-server -m q.gguf' }] }, upstream: true })
    expect((await fetchEngineInfo(cfg(srv.url, { model: 'Qwen3.8-27B-lokal' })))?.vision).toBe(false) // Qwen 3.8 ohne mmproj
    srv.setEngine({ upstream: true, vision: true })
    expect((await fetchEngineInfo(cfg(srv.url)))?.vision).toBe(true)
  })
})

describe('Ziehen und Einfuegen (PC) je nach Faehigkeit', () => {
  const files = [
    { name: 'foto.png', path: '/p/foto.png', size: 99, type: 'image/png' },
    { name: 'image.png', path: '', size: 99, type: 'image/png' },
    { name: 'bild.bmp', path: '/p/bild.bmp', size: 99, type: 'image/bmp' },
    { name: 'a.ts', path: '/p/a.ts', size: 10, type: '' }
  ]
  it('planDrop: faehig -> Bilder angenommen (mit Pfad anhaengen, ohne Pfad speichern), sonst Ablehnung mit klarem Text', () => {
    const on = planDrop(files, undefined, true)
    expect(on.attach).toEqual(['/p/foto.png', '/p/a.ts'])
    expect(on.images).toEqual([1])
    expect(on.rejected.map((r) => r.name)).toEqual(['bild.bmp'])
    const off = planDrop(files)
    expect(off.attach).toEqual(['/p/a.ts'])
    expect(off.images).toEqual([])
    expect(off.rejected.map((r) => r.reason)).toEqual([NO_VISION_REASON, NO_VISION_REASON, NO_VISION_REASON])
    expect(planDrop([{ name: 'r.png', path: '', size: 11 * 1024 * 1024, type: 'image/png' }], undefined, true).rejected[0].reason).toMatch(/zu groß/)
    expect(isSendableImage('x.JPEG')).toBe(true)
    expect(isSendableImage('x.bmp')).toBe(false)
  })
  it('onPaste: Bild aus der Zwischenablage nur bei faehigem Modell, Browser-Bild mit Text sonst als Text', () => {
    const shot = [{ name: 'image.png', type: 'image/png' }]
    expect(planPaste(shot, false, true)).toBe('all')
    expect(planPaste(shot, true, true)).toBe('all')
    expect(planPaste(shot, true, false)).toBe('text')
    expect(planPaste(shot, false, false)).toBe('all') // -> Ablehnung mit Hinweis
    expect(planPaste([{ name: 'a.ts', type: '' }, ...shot], false, false)).toBe('nonImages')
    expect(planPaste([], true, true)).toBeNull()
  })
})

describe('Daten-Export', () => {
  it('nimmt attachments/ mit', async () => {
    const { collectBackupFiles } = await import('../src/main/data-backup')
    const a = storeImageBytes(data, fakePng(10, 10), 'a.png', null)
    const rels = collectBackupFiles(data).map((x) => x.rel)
    expect(rels).toContain(`attachments/${a.file}`)
    expect(await readFile(join(data, 'attachments', a.file))).toEqual(fakePng(10, 10))
  })
})
