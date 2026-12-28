// Windows: llama-swap und SearXNG selbst suchen, wenn etwas davon nicht eingetragen ist und am ueblichen Ort nichts liegt
// (main/programme-suchen.ts). Nur ein erfundener Ordnerbaum im Speicher.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { programmeFinden, suche, suchOrte, type SuchZugriff } from '../src/main/programme-suchen'
import { DEFAULT_SETTINGS, type Settings } from '../src/core/types'

const PROFIL = 'C:\\Users\\anna'
const EXE = 'D:\\Programme\\ki\\llama-swap\\llama-swap.exe', LISTE = 'D:\\Programme\\ki\\llama-swap\\llama-swap.yaml', SUCHE = 'E:\\Daten\\Dienste\\searxng'
const DATEIEN = [
  EXE, LISTE, `${SUCHE}\\run_searxng.py`, `${SUCHE}\\venv\\Scripts\\pythonw.exe`,
  'C:\\Windows\\llama-swap\\llama-swap.exe', 'C:\\Windows\\llama-swap\\config.yaml', // Systemordner sieht niemand durch
  `${PROFIL}\\Desktop\\Spiel\\node_modules\\searxng\\run_searxng.py`
]
type Baum = SuchZugriff & { gelesen: string[] }
function baum(dateien: string[]): Baum {
  const da = (p: string): boolean => dateien.some((d) => d.toLowerCase() === p.toLowerCase() || d.toLowerCase().startsWith(p.toLowerCase().replace(/\\$/, '') + '\\'))
  const gelesen: string[] = []
  return {
    gelesen, da: async (p) => da(p),
    liste: async (p) => {
      gelesen.push(p)
      if (!da(p)) return null
      const w = p.replace(/\\$/, '') + '\\'
      return [...new Set(dateien.filter((d) => d.startsWith(w)).map((d) => d.slice(w.length).split('\\')[0]!))].map((name) => ({ name, ordner: dateien.some((d) => d.startsWith(w + name + '\\')) }))
    }
  }
}
const env = { USERPROFILE: PROFIL }
const ALLES = { exe: true, config: true, searxng: true }

describe('suche', () => {
  it('findet beides an den Dateinamen, Ebene fuer Ebene ueber alle Orte; System- und Paketordner bleiben aussen vor', async () => {
    const z = baum(DATEIEN), sofort: unknown[] = []
    expect((await suche(ALLES, suchOrte(env), z, { gefunden: (f) => sofort.push(f) })).funde).toEqual({ exePath: EXE, configPath: LISTE, searxngDir: SUCHE })
    expect(sofort).toEqual([{ exePath: EXE, configPath: LISTE }, { searxngDir: SUCHE }]) // jeder Fund wird gleich gemeldet
    expect(z.gelesen.some((p) => /Windows|node_modules/.test(p))).toBe(false)
    expect(z.gelesen.indexOf('E:\\')).toBeLessThan(z.gelesen.indexOf('D:\\Programme')) // kein Laufwerk wartet auf ein volles davor
  })
  it('Modellliste und Programm in verschiedenen Ordnern: das Programm darf bis zu drei Ebenen unter der Liste liegen und umgekehrt', async () => {
    const liste = `${PROFIL}\\Desktop\\Technik\\Server\\llama-swap.yaml`, exe = `${PROFIL}\\Desktop\\Technik\\Server\\bin\\llama-swap\\llama-swap.exe`
    expect((await suche(ALLES, suchOrte(env), baum([liste, exe]))).funde).toEqual({ exePath: exe, configPath: liste })
    const tief = [`${PROFIL}\\Documents\\a\\b\\c\\llama-swap.exe`, `${PROFIL}\\Documents\\a\\llama-swap.yaml`]
    expect((await suche(ALLES, suchOrte(env), baum(tief))).funde).toEqual({ exePath: tief[0], configPath: tief[1] })
    // ohne Modellliste zaehlt das Programm nicht; config.yaml gilt nur direkt daneben
    expect((await suche(ALLES, suchOrte(env), baum([EXE]))).funde).toEqual({})
    const daneben = [EXE, 'D:\\Programme\\ki\\llama-swap\\config.yaml', 'D:\\Programme\\config.yaml']
    expect((await suche(ALLES, suchOrte(env), baum(daneben))).funde).toEqual({ exePath: EXE, configPath: daneben[1] })
  })
  it('zweites llama-swap naeher an der Oberflaeche: eine eigene llama-swap.yaml geht vor der mitgelieferten config.yaml', async () => {
    const kopie = `${PROFIL}\\Downloads\\llama-swap_1_windows`, neben = [`${kopie}\\llama-swap.exe`, `${kopie}\\config.yaml`]
    const z = baum([...DATEIEN, ...neben]), sofort: unknown[] = []
    expect((await suche(ALLES, suchOrte(env), z, { gefunden: (f) => sofort.push(f) })).funde).toEqual({ exePath: EXE, configPath: LISTE, searxngDir: SUCHE })
    expect(sofort[0]).toEqual({ exePath: EXE, configPath: LISTE })
    // nur die mit config.yaml: die gilt, auch wenn die Zeit zu Ende geht
    expect((await suche(ALLES, suchOrte(env), baum(neben))).funde).toEqual({ exePath: neben[0], configPath: neben[1] })
    let vorbei = false
    const langsam = baum(neben), uhr = vi.spyOn(Date, 'now').mockImplementation(() => (vorbei ? 2 : 0))
    expect((await suche(ALLES, suchOrte(env), { da: langsam.da, liste: async (p) => { if (p === kopie) vorbei = true; return langsam.liste(p) } }, { bis: 1 })).funde).toEqual({ exePath: neben[0], configPath: neben[1] })
    uhr.mockRestore()
    // Programm schon eingetragen: ebenso
    expect((await suche({ exe: false, config: true, searxng: false, exePath: 'E:\\x\\y\\z\\u\\llama-swap.exe' }, suchOrte(env), baum([...DATEIEN, ...neben]))).funde).toEqual({ configPath: LISTE })
  })
  it('sagt, ob wirklich alles angesehen wurde und welche Laufwerke geantwortet haben', async () => {
    expect(await suche(ALLES, suchOrte(env), baum([`${PROFIL}\\x.txt`, 'D:\\y.txt']))).toEqual({ funde: {}, vollstaendig: true, laufwerke: ['C', 'D'] })
    expect(await suche(ALLES, suchOrte(env), baum(DATEIEN), { bis: 0 })).toEqual({ funde: {}, vollstaendig: false, laufwerke: [] })
    const viele = Array.from({ length: 21_000 }, (_, i) => `D:\\o${i}\\x.txt`)
    let n = 0
    const schnell: SuchZugriff = { da: async () => false, liste: async (p) => (n++, p === 'D:\\' ? viele.map((v) => ({ name: v.split('\\')[1]!, ordner: true })) : []) }
    expect((await suche(ALLES, suchOrte(env), schnell)).vollstaendig).toBe(false)
    expect(n).toBe(20_000)
  })
})

describe('programmeFinden', () => {
  const dir = mkdtempSync(join(tmpdir(), 'forge-programme-'))
  const merker = join(dir, 'programme-gesucht.json')
  afterEach(() => rmSync(merker, { force: true }))
  const lauf = async (s: Settings, dateien = DATEIEN, o: { bis?: number; llamaFertig?(): void; z?: Baum } = {}): Promise<{ s: Settings; z: Baum }> => {
    const z = o.z ?? baum(dateien)
    await programmeFinden({ laden: () => s, speichern: (n) => { s = n }, merker, env, zugriff: z, existiert: (p) => dateien.includes(p), bis: o.bis, llamaFertig: o.llamaFertig })
    return { s, z }
  }
  const mit = (exePath: string, configPath: string): Settings => ({ ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, exePath, configPath }, web: { ...DEFAULT_SETTINGS.web, searxngAutoStart: false } })

  it('leere Felder: traegt den Fund ein; danach wird nicht mehr gesucht', async () => {
    const { s } = await lauf(DEFAULT_SETTINGS)
    expect([s.server.exePath, s.server.configPath, s.web.searxngDir]).toEqual([EXE, LISTE, SUCHE])
    expect((await lauf(s)).z.gelesen).toEqual([])
  })

  it('nur eines der beiden Felder ausgefuellt: das andere wird ergaenzt, das ausgefuellte bleibt', async () => {
    const eigen = 'E:\\Werkzeug\\llama-swap\\llama-swap.exe', dazu = 'E:\\Werkzeug\\llama-swap.yaml'
    // liegt in der Naehe: gewinnt vor dem, was die Suche sonst faende
    let r = await lauf(mit(eigen, ''), [...DATEIEN, eigen, dazu])
    expect([r.s.server.exePath, r.s.server.configPath, r.z.gelesen]).toEqual([eigen, dazu, []])
    r = await lauf(mit('', dazu), [...DATEIEN, eigen, dazu])
    expect([r.s.server.exePath, r.s.server.configPath]).toEqual([eigen, dazu])
    // nichts in der Naehe: dann zaehlt der Fund von irgendwo
    r = await lauf(mit(eigen, ''), [...DATEIEN, eigen])
    expect([r.s.server.exePath, r.s.server.configPath]).toEqual([eigen, LISTE])
    r = await lauf(mit('', dazu), [...DATEIEN, dazu])
    expect([r.s.server.exePath, r.s.server.configPath]).toEqual([EXE, dazu])
    // das andere liegt am ueblichen Ort: nichts zu tun
    const ueblich = `${PROFIL}\\llama-swap\\config.yaml`
    r = await lauf(mit(eigen, ''), [...DATEIEN, ueblich])
    expect([r.s.server.configPath, r.z.gelesen]).toEqual(['', []])
  })

  it('beide Felder ausgefuellt oder alles am ueblichen Ort: nie eine Suche', async () => {
    const eigen = mit('E:\\x.exe', 'E:\\x.yaml')
    const a = await lauf(eigen)
    expect([a.s, a.z.gelesen]).toEqual([eigen, []])
    const b = await lauf(DEFAULT_SETTINGS, [`${PROFIL}\\llama-swap\\llama-swap.exe`, `${PROFIL}\\llama-swap\\config.yaml`, `${PROFIL}\\searxng`])
    expect([b.s, b.z.gelesen]).toEqual([DEFAULT_SETTINGS, []])
  })

  it('vollstaendig gesucht und nichts gefunden: gemerkt, keine zweite Suche', async () => {
    const leer = ['D:\\y.txt']
    expect((await lauf(DEFAULT_SETTINGS, leer)).s).toBe(DEFAULT_SETTINGS)
    expect(JSON.parse(readFileSync(merker, 'utf8'))).toMatchObject({ laufwerke: ['D'] })
    const z = (await lauf(DEFAULT_SETTINGS, leer)).z.gelesen
    expect(z.some((p) => p.startsWith('D:') || p.startsWith(PROFIL))).toBe(false) // nur ein Blick, ob ein neues Laufwerk da ist
  })

  it('gemerkt wird nur, was fehlte: Gefundenes wird nach dem Zuruecksetzen der Felder wieder gefunden', async () => {
    const ohneSuche = [EXE, LISTE]
    const erster = await lauf(DEFAULT_SETTINGS, ohneSuche)
    expect(erster.s.server.exePath).toBe(EXE)
    expect(JSON.parse(readFileSync(merker, 'utf8'))).toMatchObject({ nach: ['searxng'], laufwerke: ['D'] })
    // SearXNG fehlt weiter: keine zweite ganze Suche
    expect((await lauf(erster.s, ohneSuche)).z.gelesen.some((p) => p.startsWith('D:'))).toBe(false)
    // „Diese Seite zuruecksetzen“, Feld geleert oder Standard-Einstellungen nach einer kaputten Datei
    const danach = await lauf({ ...erster.s, server: { ...DEFAULT_SETTINGS.server } }, ohneSuche)
    expect([danach.s.server.exePath, danach.s.server.configPath]).toEqual([EXE, LISTE])
  })

  it('meldet den Ordner von llama-swap genau dann, wenn Forge ihn eingetragen hat', async () => {
    const orte: string[] = []
    const mitMeldung = async (s: Settings, dateien = DATEIEN): Promise<void> => { await programmeFinden({ laden: () => s, speichern: (n) => { s = n }, merker, env, zugriff: baum(dateien), existiert: (p) => dateien.includes(p), melden: (o) => orte.push(o) }) }
    await mitMeldung(DEFAULT_SETTINGS)
    expect(orte).toEqual(['D:\\Programme\\ki\\llama-swap'])
    await mitMeldung(mit(EXE, LISTE)) // nichts zu tun
    await mitMeldung({ ...DEFAULT_SETTINGS, server: { ...DEFAULT_SETTINGS.server, exePath: EXE, configPath: LISTE } }) // nur SearXNG gefunden
    expect(orte).toHaveLength(1)
  })

  it('abgebrochene Suche zaehlt nicht als gesucht: beim naechsten Start geht es weiter', async () => {
    expect((await lauf(DEFAULT_SETTINGS, DATEIEN, { bis: 0 })).s).toBe(DEFAULT_SETTINGS)
    expect(existsSync(merker)).toBe(false)
    expect((await lauf(DEFAULT_SETTINGS)).s.server.exePath).toBe(EXE)
  })

  it('ein Laufwerk fehlte beim ersten Mal: kommt es zurueck, wird dort nachgesehen', async () => {
    const ohneE = DATEIEN.filter((d) => !d.startsWith('E:'))
    const erster = await lauf(DEFAULT_SETTINGS, ohneE)
    expect([erster.s.server.exePath, erster.s.web.searxngDir ?? '']).toEqual([EXE, ''])
    expect(existsSync(merker)).toBe(true)
    expect((await lauf(erster.s)).s.web.searxngDir).toBe(SUCHE)
  })

  it('der Modell-Server wartet nur, bis llama-swap geklaert ist - auch wenn nichts fehlt oder nichts zu finden ist', async () => {
    let gelesen = -1
    const z = baum(DATEIEN)
    await lauf(DEFAULT_SETTINGS, DATEIEN, { z, llamaFertig: () => { if (gelesen < 0) gelesen = z.gelesen.length } })
    expect(gelesen).toBeGreaterThan(0)
    expect(gelesen).toBeLessThan(z.gelesen.length)
    for (const [s, dateien] of [[mit('E:\\x.exe', 'E:\\x.yaml'), DATEIEN], [DEFAULT_SETTINGS, []]] as const) {
      let fertig = 0
      await lauf(s, [...dateien], { llamaFertig: () => { fertig++ } })
      expect(fertig).toBeGreaterThan(0)
    }
  })
})
