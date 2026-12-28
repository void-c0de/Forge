// Vorschau im echten Electron, zweiter Teil: Fragen der Seite, eingebettete Seiten, Bilder und markierter Text an der Notiz, Notiz waehrend ein
// Auftrag laeuft, Punkte durch Befehle, angehaltene Seite. Alles erfunden, kein Modell. Linux: xvfb-run -a npx vitest run <diese Datei>.
import { describe, expect, it } from 'vitest'
import { anzeige, ende, ruf, starteProbe, texteVon } from './vorschau-e2e-hilfe'

const CSS = 'body { margin: 30px; font: 16px sans-serif; } h1 { color: rgb(20, 20, 20); } h2 { font-size: 20px; } iframe { border: 3px solid #999; width: 320px; height: 160px; display: block; }\n'
const seite = (satz: string): string => `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Außen</title><link rel="stylesheet" href="stil.css"></head>
<body><h1>Außen</h1>
<p class="satz">${satz}</p>
<iframe class="karte" src="teil.html"></iframe>
<iframe class="fremd" sandbox srcdoc="<h3>abgeschottet</h3>"></iframe></body></html>`
const TEIL = `<!doctype html><html lang="de"><head><meta charset="utf-8"><link rel="stylesheet" href="stil.css"></head>
<body>
<h2>Innen</h2><div style="height:600px">lang</div></body></html>`

describe.skipIf(!anzeige)('Vorschau in der echten App: der Rest', () => {
  it('beantwortet Fragen, zeigt in Rahmen, nimmt Bilder und Text an, reiht Notizen ein, merkt Befehle und hält still', async () => {
    const { r, mock } = await starteProbe({
      probe: 'vorschau-rest', vision: true,
      script: [
        ruf('write_file', { path: 'stil.css', content: CSS }), ruf('write_file', { path: 'teil.html', content: TEIL }), ruf('write_file', { path: 'index.html', content: seite('Ein alter Satz auf der Seite.') }), ruf('verify', {}), { content: '<titel>Seite mit Rahmen bauen</titel>\n## Fertig\n- Ergebnis: Die Seite steht.' },
        ruf('write_file', { path: 'stil.css', content: CSS.replace('font-size: 20px', 'font-size: 40px') }), ...ende('Die Überschrift ist größer.'),
        ruf('write_file', { path: 'index.html', content: seite('Ein neuer Satz auf der Seite.') }), ...ende('Der Satz ist neu.'),
        ruf('run_command', { command: 'node -e "setTimeout(() => {}, 4000)"' }),
        ruf('write_file', { path: 'stil.css', content: CSS.replace('font-size: 20px', 'font-size: 40px').replace('rgb(20, 20, 20)', 'red') }), ...ende('Die Überschrift ist rot.'), { content: '[]' }, // danach fragt der Lernspeicher einmal nach
        ruf('run_command', { command: `node -e "const f=require('fs');f.writeFileSync('stil.css',f.readFileSync('stil.css','utf8').replace('red','green'))"` }), ...ende('Jetzt grün.')
      ]
    })
    if (process.env['FORGE_ZEIG']) (await import('node:fs')).writeFileSync(process.env['FORGE_ZEIG'], JSON.stringify(r, null, 1))
    // Hinweis: die Seite laeuft weiter, keine Schreibmarke geklaut; Frage: OK, Abbrechen, Text
    expect(r.alert).toMatchObject({ weiter: true, fokus: 'TEXTAREA' })
    expect(r.alert.zeile).toContain('Die Seite meldet: Gespeichert')
    expect(r.waehrendFrage).toEqual({ forge: 2, fokus: 'TEXTAREA' })
    expect(r.confirm.zeile).toContain('Wirklich alles löschen?')
    expect(r.confirm.zeile).toContain('Das lässt sich nicht zurücknehmen.')
    expect(r.confirm.weg).toBe(true)
    expect(r.prompt.vorgabe).toBe('Vorgabe')
    expect(r.neuLaden.ms).toBeLessThan(3000)
    expect(r.neuLaden.frage).toBe(false)
    // Dauerfeuer bremst nur die Seite selbst
    expect(r.dauerfeuer.laengste).toBeLessThan(300)
    expect(r.dauerfeuer.knopf).toContain('Nicht mehr fragen')
    expect(r.stumm).toBe(true)
    expect(r.drucken).toContain('drucken')
    expect(r.fenster).toBe(0)
    expect(r.nochDa).toBe(true)
    expect(r.konsole).toEqual([]) // das Zeige-Skript macht selbst keine Fehler
    // Eingebettete Seite
    expect(r.rahmen).toEqual({ name: 'Überschrift', passt: true })
    expect(r.notizRahmen).toContain('Größer bitte')
    expect(r.markeRollt).toBe(-30)
    const texte = texteVon(mock)
    const eins = texte.find((t) => t.includes('Notiz 1 – Überschrift.txt'))!
    expect(eins).toMatch(/Quelle: teil\.html, Zeile 3/)
    expect(eins).toContain('Selektor: iframe.karte >>> h2')
    expect(eins).toContain('Eingebettete Seite: /teil.html')
    // Ausschnitt und eigenes Bild kommen beide an
    expect(eins).toContain('Der Ausschnitt der Seite hängt als Bild an der Nachricht')
    expect(eins).toContain('als Beispiel mitgeschickt')
    expect(Math.max(...mock.requests.map((q) => q.images ?? 0))).toBeGreaterThanOrEqual(2)
    // Markierter Text
    expect(r.markiert.name).toBe('Text „alter Satz“')
    expect(r.markiert.pins).toEqual(['1:fertig', '2:fertig'])
    expect(texte.find((t) => t.includes('Notiz 2 – '))).toMatch(/Quelle: index\.html, Zeile 3/)
    // Waehrend ein Auftrag laeuft: eingereiht in denselben Auftrag
    expect(r.waehrend.gleich).toContain('3:wartet')
    expect(r.waehrend.auftraege).toBe(1)
    expect(r.waehrend.faden).toContain('Die Überschrift ist rot.')
    // Befehl
    expect(r.befehl.neu).toBe(1)
    expect(r.befehl.datei).toBe(true)
    expect(JSON.parse(r.befehl.namen).at(-1)).toBe('stil.css geändert')
    // Ruhe
    expect(r.ruhe).toMatchObject({ lebt: true, gleich: true, merkmal: 7, nochmal: 7, laeuftWieder: true })
    expect(r.ruhe.takt).toBeLessThan(500) // in 6,5 s verdeckt waeren es sonst rund 650
  }, 160_000)
})
