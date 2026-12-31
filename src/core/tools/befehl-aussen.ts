// Welle 88: Loescht, verschiebt, ueberschreibt ein Befehl erkennbar etwas AUSSERHALB des Projekts (oder leitet er dorthin um), fragt Forge
// vorher - in jedem Modus, auch in „auto“. Frei bleiben: alle Ordner des Projekts, die Temp-Ordner und Forges eigener Bereich (Kopien).
// Nur technischer Schutz: Es zaehlt allein, wohin der Befehl greift. Pfade, die sich nicht aufloesen lassen (Variablen, $( … )), fragen
// nicht - ausser der Text nennt woertlich die Wurzel oder den Heimordner (~, $HOME, %USERPROFILE%). Was ein Skript von sich aus tut,
// ist von aussen nicht zu sehen. Zerlegt wird mit befehl-teile.ts wie bei „nur lesen“; hier wird nichts ausgefuehrt und nichts gefragt.
import { homedir, tmpdir } from 'node:os'
import { posix, win32 } from 'node:path'
import { echterPfad, relIn, type OrdnerSatz, type Wurzel } from '../ordner'
import { innererBefehl, ohneVorspann, programmName, zerlege, type Sprache, type Wort } from './befehl-teile'
import { echtesFs, pfadInfo } from './paths'

/** pfad = Ort ausserhalb, an dem der Befehl etwas aendert; art „laufwerk“ = greift roh auf ein Laufwerk zu (pfad = Name des Programms). */
export interface AussenZiel { pfad: string; art: 'pfad' | 'laufwerk' }

const LOESCHT = /^(rm|rmdir|unlink|del|erase|rd|rimraf|trash|shred|truncate|remove-item|ri|clear-content|clc)$/i
const VERSCHIEBT = /^(mv|move|move-item|mi)$/i
const BENENNT = /^(ren|rename|rename-item|rni)$/i
const KOPIERT = /^(cp|copy|copy-item|cpi|xcopy|robocopy|rsync|install)$/i
/** Schreiben in eine genannte Datei („sc“ fehlt mit Absicht: in der Eingabeaufforderung steuert es Dienste). */
const SCHREIBT = /^(tee|tee-object|set-content|add-content|ac|out-file)$/i
const AM_ORT = /^(sed|perl|ruby)$/i
const LISTET = /^(ls|dir|find|get-childitem|gci|get-item|gi)$/i
const REICHT_WEITER = /^(xargs|parallel)$/i
/** Die kurze feste Liste fuer rohe Laufwerke; „format“ zaehlt nur unter Windows und nur mit Laufwerksbuchstaben. */
const ROH = /^(mkfs(\..+)?|mke2fs|mkswap|wipefs|fdisk|sfdisk|sgdisk|gdisk|parted|blkdiscard|diskpart|diskutil|format-volume|clear-disk|initialize-disk|remove-partition)$/i
const GERAET = /^(\/dev\/(sd|hd|vd|xvd|nvme|mmcblk|disk|rdisk|mapper\/|loop|md)|\\\\\.\\(physicaldrive|harddisk|[a-z]:?$))/i
const NIRGENDS = /^(nul:?|con:?|-|&?\d|\/dev\/.*|\/proc\/.*)$/i
/** Temp-Ordner, wie sie in sh-Befehlen woertlich stehen (auch unter Windows: Git Bash). Gilt nur, wenn der Satz keine eigenen nennt. */
const TEMP_TEXT = /^\/(tmp|var\/tmp|dev\/shm|private\/tmp|private\/var\/tmp)(\/|$)/
/** Schalter, deren Wert kein Pfad ist (PowerShell: Inhalt, Auswahl; dazu wenige von truncate, install, rsync). */
const WERT_STATT_PFAD = /^-(value|encoding|filter|include|exclude|erroraction|ea|name|newname|itemtype|type|depth|inputobject|stream|driveletter|number)$/i
const WERT_JE_PROGRAMM: Record<string, RegExp> = { truncate: /^-(s|r)$/, install: /^-(m|o|g)$/, rsync: /^-e$/ }
const PLATZHALTER = /[*?]/
/** Gegenprobe: Befehle der Eingabeaufforderung, an denen Schalter ohne Leerzeichen haengen duerfen („rd/s/q x“, „del/q x“). */
const CMD_EIGEN = /^(rd|rmdir|del|erase|move|copy|xcopy|ren|rename|robocopy|format)$/i
const SHELL = /^(bash|sh|zsh|dash|ksh|ash)$/i
/** Gegenprobe: so viele geschweifte Klammern loest ein Befehl hoechstens einzeln auf; darueber zaehlt der feste Anfang des Pfads. */
const KLAMMERN_MAX = 64
/** Gegenprobe: Laufwerks-Programme, die nur etwas anzeigen (fdisk -l, diskutil list, diskpart /?), sind kein Zugriff auf ein Laufwerk. */
function zeigtLaufwerkeNur(programm: string, rest: string[]): boolean {
  if (rest.length === 1 && /^(--help|-h|-\?|\/\?|-V|--version)$/.test(rest[0]!)) return true
  if (/^(fdisk|sfdisk|parted)$/i.test(programm) && rest.some((x) => /^(-l|--list)$/.test(x))) return true
  return /^diskutil$/i.test(programm) && /^(list|info)$/i.test(rest[0] ?? '')
}
/** Gegenprobe: das Programm, das xargs/parallel startet (erstes Wort nach den Schaltern, sudo & Co. uebergangen) - nicht irgendein Wort dahinter. */
function gestartet(rest: string[]): string {
  for (let i = 0; i < rest.length; i++) {
    const x = rest[i]!
    if (/^-[InPLdsEaj]$/.test(x)) { i++; continue }
    if (x.startsWith('-') || /^(sudo|doas|env|nice|nohup|command|time)$/i.test(x)) continue
    return programmName(x)
  }
  return ''
}

const befehlVon = (name: string, args: Record<string, unknown>): string => {
  const v = name === 'run_command' || name === 'run_background' ? args.command : name === 'verify' ? args.target : undefined
  return typeof v === 'string' ? v.trim() : ''
}

/** Temp-Ordner dieses Rechners (Befehle duerfen dort frei aufraeumen). */
function systemTemp(win: boolean): string[] {
  const e = process.env
  return [tmpdir(), e.TMPDIR, e.TEMP, e.TMP, win ? win32.join(e.SystemRoot ?? 'C:\\Windows', 'Temp') : undefined].filter((x): x is string => !!x)
}

/** Wo aendert der Befehl erkennbar etwas ausserhalb des Projekts? Leer = nirgends (oder kein Befehl, oder nur der Hauptordner ist bekannt). */
export function befehlAussen(w: Wurzel | undefined, name: string, args: Record<string, unknown>): AussenZiel[] {
  const cmd = befehlVon(name, args)
  if (!cmd || !w || typeof w === 'string') return []
  const win = (w.platform ?? process.platform) === 'win32'
  const start = typeof args.cwd === 'string' && args.cwd.trim() ? pfadInfo(w, args.cwd, 'lesen') : null
  const funde = new Map<string, AussenZiel>()
  // Windows: Es laeuft cmd.exe, geschrieben ist der Befehl oft wie fuer PowerShell oder bash - was eine der Lesarten findet, zaehlt
  for (const sprache of win ? (['cmd', 'ps'] as const) : (['sh'] as const)) new Lauf(w, start?.ok ? start.abs : w.cwd, win, funde).geh(cmd, sprache, 0)
  return [...funde.values()]
}

/** „sudo -u root rm …“: Schalter von sudo/doas, die einen Wert haben, samt Wert weglassen (sonst gaelte der Wert als Programm). */
function ohneSudoWerte(worte: Wort[]): Wort[] {
  if (!/^(sudo|doas)$/i.test(programmName(worte[0]?.text ?? ''))) return worte
  const out = [worte[0]!]
  let i = 1
  for (; i < worte.length && worte[i]!.text.startsWith('-'); i++) { if (/^-[ugpCDRTUh]$/.test(worte[i]!.text)) i++; else out.push(worte[i]!) }
  return [...out, ...worte.slice(i)]
}
/** Dateien, die sed -i / perl -i / ruby -i an Ort und Stelle aendert: alles ausser Schaltern, dem Wert von -e/-f und (sed ohne -e) dem Skript. */
function amOrt(programm: string, rest: string[]): string[] {
  const out: string[] = []
  let skript = /^sed$/i.test(programm) && !rest.some((x) => /^(-[a-zA-Z]*[ef]|--(expression|file)(=.*)?)$/.test(x))
  for (let i = 0; i < rest.length; i++) {
    const x = rest[i]!
    // sed: -e/-f haben einen Wert (-E nicht); perl/ruby: -e/-E. Ein leeres Wort ist der Anhang von „sed -i ''“ (macOS)
    if ((/^sed$/i.test(programm) ? /^-[a-zA-Z]*[ef]$/ : /^-[a-zA-Z]*[eE]$/).test(x)) { i++; continue }
    if (!x || x.startsWith('-')) continue
    if (skript) { skript = false; continue }
    out.push(x)
  }
  return out
}

class Lauf {
  private readonly P: typeof posix
  private readonly home: string
  private readonly temp: string[]
  private davor: string[] = []
  private vorher: string
  /** Nach „cd $ZIEL“ ist nicht mehr bekannt, wo der Befehl steht: relative Pfade lassen sich dann nicht aufloesen. */
  private ortUnklar = false
  private klammern = 0

  constructor(private readonly w: OrdnerSatz, private ort: string, private readonly win: boolean, private readonly funde: Map<string, AussenZiel>) {
    this.vorher = ort
    this.P = win ? win32 : posix
    this.home = w.home ?? homedir()
    const fs = w.fs ?? echtesFs
    const roh = w.temp ?? systemTemp(win)
    this.temp = [...new Set([...roh, ...roh.map((t) => fs.realpath(t)).filter((x): x is string => !!x)])]
  }

  /** Absoluter Pfad eines Worts; null = nicht aufloesbar (Variable, Adresse im Netz, unbekannter Ort). */
  private pfad(p: string): string | null {
    let roh = p.replace(/^(~|\$HOME|\$\{HOME\}|%USERPROFILE%|\$env:USERPROFILE|\$\{env:USERPROFILE\})(?=$|[\\/])/i, () => this.home)
    if (!this.ortUnklar) roh = roh.replace(/^(\$PWD|\$\{PWD\}|%CD%)(?=$|[\\/])/i, () => this.ort)
    if (this.win) roh = roh.replace(/^\\\\[?.]\\(?=[a-z]:)/i, '').replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])\//i, '$1:/').replace(/^([a-z]:)(?![\\/])/i, '$1\\') // Git Bash, WSL; „D:“ = das Laufwerk
    // \\rechner\c$\…: das $ gehoert zum Namen der Freigabe und ist keine Variable
    const ohneFreigabe = this.win ? roh.replace(/^(\\\\[^\\/$]+[\\/][^\\/$]+)\$(?=$|[\\/])/, (_, a: string) => a) : roh
    if (!roh || roh.length > 1000 || /[$`]|%[^%\\/]+%/.test(ohneFreigabe) || /^[a-z][a-z0-9+.-]+:\/\//i.test(roh)) return null
    if (this.P.isAbsolute(roh)) return roh
    return this.ortUnklar ? null : this.P.resolve(this.ort, roh)
  }

  private merke(z: AussenZiel): void {
    const k = `${z.art}:${this.win ? z.pfad.toLowerCase() : z.pfad}`
    if (!this.funde.has(k)) this.funde.set(k, z)
  }

  /**
   * Ein Pfad, den der Befehl aendert. durch = es zaehlt, wohin der Pfad wirklich fuehrt (Schreiben, Kopierziel, alles unterhalb).
   * Ohne durch (loeschen, verschieben): Liegt der Eintrag selbst im Projekt, ist es eine Verknuepfung nach aussen - sie zu entfernen
   * aendert draussen nichts. Mit Schluss-Trenner oder Platzhalter („link/“, „link/*“) geht es durch die Verknuepfung: das Ziel zaehlt.
   */
  private pruefe(wort: string, durch: boolean): void {
    const text = wort.trim()
    // Uebrig gebliebenes Anfuehrungszeichen: Die Eingabeaufforderung kennt ' nicht als Klammer - dieses Wort ist dann kein ganzer Pfad
    if (/^['"]|['"]$/.test(text)) return
    if (GERAET.test(text)) { this.merke({ pfad: text, art: 'laufwerk' }); return } // „> /dev/sdb“, dd of=\\.\PhysicalDrive1
    if (!text || NIRGENDS.test(text)) return
    const klammer = this.win ? null : /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/.exec(text) // sh: rm -rf {../a,b}
    if (klammer && this.klammern++ < KLAMMERN_MAX) { for (const x of klammer[2]!.split(',')) this.pruefe(klammer[1]! + x + klammer[3]!, durch); return }
    if (klammer) { this.pruefe(klammer[1]! + '*', true); return } // zu viele: alles unter dem festen Anfang
    const abs = this.pfad(text)
    if (!abs || (!this.w.temp && TEMP_TEXT.test(abs.replace(/\\/g, '/')))) return
    let ziel = this.P.resolve(abs)
    const teile = ziel.split(this.P.sep)
    const i = teile.findIndex((t) => PLATZHALTER.test(t))
    if (i >= 0) {
      ziel = teile.slice(0, i).join(this.P.sep) || this.P.sep
      if (/^[A-Za-z]:$/.test(ziel)) ziel += this.P.sep
      durch = true
    }
    if (/[\\/]$/.test(text) && (this.win || text.endsWith('/'))) durch = true
    if (this.aussen(ziel, durch)) this.merke({ pfad: ziel, art: 'pfad' })
  }

  private aussen(ziel: string, durch: boolean): boolean {
    const fs = this.w.fs ?? echtesFs
    const echt = echterPfad(ziel, fs, this.w.platform) ?? ziel
    if (this.temp.some((t) => relIn(t, ziel, this.w.platform) !== null || relIn(t, echt, this.w.platform) !== null)) return false
    const z = pfadInfo(this.w, ziel, 'lesen')
    // im Projekt, in Forges eigenem Bereich (Kopien) oder nicht pruefbar: keine Frage
    if (z.ok || z.why !== 'outside') return false
    return durch || !pfadInfo(this.w, this.P.dirname(ziel), 'lesen').ok
  }

  /** Pfade eines Programms: ohne Schalter und ohne Werte, die kein Pfad sind; ziel = ausdruecklich genanntes Ziel (-t, -Destination). */
  private pfade(programm: string, rest: string[]): { alle: string[]; ziel?: string } {
    const alle: string[] = []
    let ziel: string | undefined
    const eigen = WERT_JE_PROGRAMM[programm.toLowerCase()]
    const dazu = (x: string): void => { for (const y of this.win ? x.split(',') : [x]) if (y) alle.push(y) }
    for (let i = 0; i < rest.length; i++) {
      const x = rest[i]!
      if (x === '--' && !this.win) { for (const y of rest.slice(i + 1)) dazu(y); break }
      const m = /^--?(path|literalpath|filepath|destination|target-directory)[:=](.+)$/i.exec(x)
      if (m) { if (/^(destination|target-directory)$/i.test(m[1]!)) ziel = m[2]!; else dazu(m[2]!); continue }
      if (/^-destination$/i.test(x) || (x === '-t' && !this.win && (KOPIERT.test(programm) || VERSCHIEBT.test(programm)))) { ziel = rest[++i]; continue }
      if (WERT_STATT_PFAD.test(x) || eigen?.test(x)) { i++; continue }
      if (x.startsWith('-') || (this.win && /^\/[a-z?][\w:+-]*$/i.test(x))) continue
      dazu(x)
    }
    return { alle, ...(ziel ? { ziel } : {}) }
  }

  geh(cmd: string, sprache: Sprache, tiefe: number): void {
    /** Was diese Kette (a | b) zuletzt aufgezaehlt hat: „dir X | Remove-Item“, „find X | xargs rm“. */
    let gelistet: string[] = []
    for (const t of zerlege(cmd, sprache, this.win)) {
      if (t.innen !== undefined) { // ( … ), $( … ), { … }: danach geht es am alten Ort weiter
        const ort = this.ort, unklar = this.ortUnklar
        if (tiefe < 5) this.geh(t.innen, sprache, tiefe + 1)
        this.ort = ort; this.ortUnklar = unklar
        continue
      }
      if (!t.nachRohr) gelistet = []
      for (const z of t.ziele) this.pruefe(z, true)
      let worte = ohneVorspann(ohneSudoWerte(t.worte)).worte
      // Eingabeaufforderung: if [not] exist X befehl / if errorlevel 1 befehl / if a==b befehl
      // … auch: if /i a==b befehl / if defined X befehl / if 1 equ 1 befehl / for %i in (…) do befehl
      if (this.win && /^\/i$/i.test(worte[0]?.text ?? '')) worte = worte.slice(1)
      if (/^not$/i.test(worte[0]?.text ?? '')) worte = worte.slice(1)
      if (/^(exist|errorlevel)$/i.test(worte[0]?.text ?? '') || (this.win && /^defined$/i.test(worte[0]?.text ?? ''))) worte = worte.slice(2)
      else if (worte[0]?.text.includes('==')) worte = worte.slice(1)
      else if (this.win && /^(equ|neq|lss|leq|gtr|geq)$/i.test(worte[1]?.text ?? '')) worte = worte.slice(3)
      else if (this.win && /^(equ|neq|lss|leq|gtr|geq)$/i.test(worte[0]?.text ?? '')) worte = worte.slice(2) // die Zahl davor ging schon mit dem „if“ weg
      const tu = this.win && /^for$/i.test(worte[0]?.text ?? '') ? worte.findIndex((x) => /^do$/i.test(x.text)) : -1
      if (tu > 0) worte = worte.slice(tu + 1)
      // Eingabeaufforderung: „@del x“ und Schalter ohne Leerzeichen („rd/s/q x“)
      const kleb = this.win ? /^@*([a-z]+)((?:\/[a-z?][\w:+-]*)*)$/i.exec(worte[0]?.text ?? '') : null
      if (kleb && kleb[0] !== kleb[1] && (!kleb[2] || CMD_EIGEN.test(kleb[1]!))) {
        const ab = worte[0]!.ab
        worte = [{ text: kleb[1]!, ab }, ...kleb[2]!.split('/').filter(Boolean).map((x) => ({ text: '/' + x, ab })), ...worte.slice(1)]
      }
      const programm = programmName(worte[0]?.text ?? '')
      let rest = worte.slice(1).map((x) => x.text)
      const innen = innererBefehl(programm, worte, t.roh)
      // Eingabeaufforderung kennt ' nicht als Klammer: Was fuer PowerShell ein Text in '…' ist, zerfaellt hier in Woerter - sie zaehlen nicht
      if (sprache === 'cmd') { let offen = false; rest = rest.filter((x) => { const war = offen; if (!offen && x.startsWith("'") && !(x.length > 1 && x.endsWith("'"))) offen = true; else if (offen && x.endsWith("'")) offen = false; return !war && !offen }) }
      if (innen && tiefe < 5) {
        const ort = this.ort, unklar = this.ortUnklar
        this.geh(innen.text, innen.sprache, tiefe + 1)
        if (!innen.hier) { this.ort = ort; this.ortUnklar = unklar }
        continue
      }
      // „bash <<EOF … EOF“: Die Shell fuehrt den Text aus (bei cat, python, node bleibt er Text)
      if (t.text && SHELL.test(programm) && rest.every((x) => x.startsWith('-')) && tiefe < 5) {
        const ort = this.ort, unklar = this.ortUnklar
        this.geh(t.text, 'sh', tiefe + 1)
        this.ort = ort; this.ortUnklar = unklar
        continue
      }
      const { alle, ziel } = this.pfade(programm, rest)
      if (/^(cd|chdir|pushd|set-location|sl)$/i.test(programm)) {
        if (/^pushd$/i.test(programm)) this.davor.push(this.ort)
        const wohin = rest[0] === '-' ? this.vorher : alle[0] ? this.pfad(alle[0]) : sprache === 'sh' && /^cd$/.test(programm) && !rest.length ? this.home : this.ort
        if (wohin) { this.vorher = this.ort; this.ort = this.P.resolve(wohin) } else this.ortUnklar = true
        continue
      }
      if (/^popd$/i.test(programm)) { this.ort = this.davor.pop() ?? this.ort; continue }
      if ((ROH.test(programm) && !zeigtLaufwerkeNur(programm, rest)) || (this.win && /^format$/i.test(programm) && rest.some((x) => /^[a-z]:(\\|\/.*)?$/i.test(x)))) { this.merke({ pfad: programm, art: 'laufwerk' }); continue }
      if (/^dd$/i.test(programm)) { for (const x of rest) { const m = /^of=(.+)$/i.exec(x); if (m) this.pruefe(m[1]!, true) } continue }
      if (/^find$/i.test(programm)) {
        const ab = rest.findIndex((x) => /^[-(!]/.test(x))
        const orte = ab < 0 ? rest : rest.slice(0, ab)
        const loescht = rest.some((x, k) => x === '-delete' || (/^-(exec|execdir|ok|okdir)$/.test(x) && LOESCHT.test(programmName(rest[k + 1] ?? ''))))
        if (loescht) for (const p of orte) this.pruefe(p, true)
        else gelistet = orte
        continue
      }
      if (LISTET.test(programm)) { gelistet = alle; continue }
      if (t.nachRohr && gelistet.length && ((LOESCHT.test(programm) && !alle.length) || (REICHT_WEITER.test(programm) && LOESCHT.test(gestartet(rest))))) {
        for (const p of gelistet) this.pruefe(p, true)
        continue
      }
      // „del ordner“ leert den Ordner - auch den hinter einer Verknuepfung (rd entfernt nur die Verknuepfung)
      if (LOESCHT.test(programm)) for (const p of alle) this.pruefe(p, this.win && /^(del|erase)$/i.test(programm))
      else if (BENENNT.test(programm)) { if (alle[0]) this.pruefe(alle[0], false) }
      else if (VERSCHIEBT.test(programm)) {
        const nach = ziel ?? (alle.length > 1 ? alle.pop() : undefined)
        for (const p of alle) this.pruefe(p, false)
        if (nach) this.pruefe(nach, true)
      } else if (KOPIERT.test(programm)) {
        const nach = ziel ?? (/^robocopy$/i.test(programm) ? alle[1] : alle.length > 1 ? alle[alle.length - 1] : undefined)
        if (nach) this.pruefe(nach, true)
        if (rest.some((x) => /^(\/move?|--remove-source-files)$/i.test(x))) for (const p of alle) if (p !== nach) this.pruefe(p, false)
      } else if (SCHREIBT.test(programm)) for (const p of alle) this.pruefe(p, true)
      else if (AM_ORT.test(programm) && rest.some((x) => /^(-[a-hj-zA-HJ-LN-Z]*i|--in-place)/.test(x))) for (const p of amOrt(programm, rest)) this.pruefe(p, true) // sed -i
    }
  }
}
