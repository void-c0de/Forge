// Welle 74: „Nur lesen“ gilt auch fuer Befehle. Ein Befehl, der einen solchen Ordner erkennbar aendert (Umleitung, cp/mv-Ziel, rm, mkdir,
// cd dorthin …), laeuft nicht; nennt er ihn nur und ist nicht klar, was er dort tut, fragt Forge vorher. Was ein Skript von sich aus
// tut, ohne den Ordner zu nennen, ist von aussen nicht zu sehen - das sagt auch der Hilfetext am Recht.
// Aufgeteilt und ausgepackt wird der Befehl in befehl-teile.ts. Zum Schluss ein Netz: Fuehrt irgendein Stueck des Textes in einen solchen
// Ordner und zeigt der Teil nicht sicher nur etwas an, wird gefragt - lieber einmal zu oft als einmal zu wenig.
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import type { FolderInfo } from '../types'
import { relIn, type OrdnerSatz, type Wurzel } from '../ordner'
import { commandWrites } from '../review/loop-brake'
import { isReadOnlyCommand } from '../permissions'
import { innererBefehl, ohneVorspann, programmName, stuecke, zerlege, type Sprache, type Teil } from './befehl-teile'
import { pfadInfo } from './paths'

export type BefehlUrteil = { art: 'schreibt'; satz: string; folder: FolderInfo } | { art: 'unklar'; folder: FolderInfo } | null

/** Programme, deren Pfade geschrieben oder geloescht werden (cp/copy & Co.: nur das Ziel, siehe KOPIERT). */
const AENDERT = /^(rm|rmdir|del|erase|rd|mkdir|md|touch|chmod|chown|truncate|shred|rimraf|trash|remove-item|ri|new-item|ni|set-content|sc|add-content|ac|clear-content|clc|out-file|rename-item|rni|ren|rename)$/i
const KOPIERT = /^(cp|copy|copy-item|cpi|xcopy|robocopy|rsync|install|ln|mklink)$/i
const VERSCHIEBT = /^(mv|move|move-item|mi)$/i
/** Trifft auch alles darunter: „rm -r ..“ nimmt einen Nur-lesen-Ordner mit, der dort liegt. */
const SAMT_INHALT = /^(rm|rmdir|del|erase|rd|chmod|chown|rimraf|trash|remove-item|ri|rename-item|rni|ren|rename|mv|move|move-item|mi)$/i
/** Zeigt nur an (auch in einer Kette): nennt der Teil den Ordner, passiert dort nichts. */
const ZEIGT = /^(ls|dir|cat|type|head|tail|less|more|wc|grep|rg|findstr|find|tree|stat|file|diff|cmp|echo|get-content|gc|get-childitem|gci|select-string|test|\[|jq|du|cut|nl|basename|dirname|md5sum|sha\d*sum|test-path|get-item|gi|get-itemproperty|get-filehash|fc|sort)$/i
const ZEIGT_NICHT_NUR = /\s-(delete|exec|execdir|ok|okdir|fls|fprint\w*)\b|\s--(pre|output|hostname-bin)\b/
/** Tut etwas mit dem, was die Teile davor in der Kette aufzaehlen (dir … | Remove-Item, find … | xargs rm). */
const NIMMT_AUF = /^(xargs|parallel|foreach-object|foreach|%|iex|invoke-expression|bash|sh|zsh|dash|ksh|cmd|powershell|pwsh)$/i
const NIRGENDS = /^(nul|con|&?\d|\/dev\/(null|stdout|stderr|tty|fd\/\d+))$/i

const befehlVon = (name: string, args: Record<string, unknown>): string => {
  const v = name === 'run_command' || name === 'run_background' ? args.command : name === 'verify' ? args.target : undefined
  return typeof v === 'string' ? v.trim() : ''
}
/** Schalter, mit denen ein sonst nur anzeigendes Programm doch schreibt oder etwas startet. */
const SCHREIBT_DOCH: Record<string, RegExp> = { tree: /\s-o\b/, sort: /\s['"]?(-[a-z]*o|--(o|co)|\/o)/i }
/** „git -C ordner“ und „--no-pager“ sagen nur, wo und wie angezeigt wird. „-c“ bleibt stehen: Es kann Programme starten. */
const GIT_ORT = /^git(?:\s+(?:-C\s+(?:"[^"]*"|'[^']*'|[^\s"']+)|--no-pager))+(?=\s)/
/** Zeilen einer Datei zeigen: sed -n '1,40p' datei - genau so, ohne weitere Schalter. */
const SED_ZEIGT = /^sed\s+-n\s+(['"]?)\d+(,(\d+|\$))?p\1(?=\s|$)(?!.*\s['"]?-)/
const nurAnzeige = (programm: string, t: Teil): boolean => {
  const roh = t.roh.trim()
  return isReadOnlyCommand(roh.replace(GIT_ORT, 'git')) || SED_ZEIGT.test(roh) || (ZEIGT.test(programm) && !ZEIGT_NICHT_NUR.test(roh) && !SCHREIBT_DOCH[programm.toLowerCase()]?.test(roh))
}

/** Was macht der Befehl mit Ordnern, die nur zum Lesen da sind? null = nichts Erkennbares (oder es gibt keine). */
export function befehlUndNurLesen(w: Wurzel | undefined, name: string, args: Record<string, unknown>): BefehlUrteil {
  const cmd = befehlVon(name, args)
  if (!cmd || !w || typeof w === 'string') return null
  if (!w.list().some((f) => f.access !== 'aendern')) return null
  const start = typeof args.cwd === 'string' && args.cwd.trim() ? pfadInfo(w, args.cwd, 'lesen') : null
  const ort = start?.ok ? start.abs : w.cwd
  if ((w.platform ?? process.platform) !== 'win32') return new Pruefung(w, ort).urteil(cmd, 'sh')
  // Windows: Es laeuft cmd.exe, geschrieben ist der Befehl aber oft wie fuer PowerShell oder bash. Beide Lesarten; sind sie sich uneins: fragen.
  const a = new Pruefung(w, ort).urteil(cmd, 'cmd'), b = new Pruefung(w, ort).urteil(cmd, 'ps')
  if (a?.art === b?.art) return a
  return { art: 'unklar', folder: (a ?? b)!.folder }
}

interface Treffer { satz: string; folder: FolderInfo }
class Pruefung {
  private readonly P: typeof posix
  private readonly win: boolean
  private readonly gesperrt: FolderInfo[]
  private unklar: FolderInfo | null = null
  /** pushd bzw. „cd -“ */
  private davor: string[] = []
  private vorher: string

  constructor(private readonly w: OrdnerSatz, private ort: string) {
    this.vorher = ort
    this.win = (w.platform ?? process.platform) === 'win32'
    this.P = this.win ? win32 : posix
    this.gesperrt = w.list().filter((f) => f.access !== 'aendern')
  }

  urteil(cmd: string, sprache: Sprache): BefehlUrteil {
    const n = this.lauf(cmd, sprache, 0)
    return n ? { art: 'schreibt', ...n } : this.unklar ? { art: 'unklar', folder: this.unklar } : null
  }

  /** Absoluter Pfad eines Stuecks; null = keiner (Variable, Adresse im Netz). */
  private pfad(p: string): string | null {
    let roh = p.replace(/^(~|\$HOME|\$\{HOME\}|%USERPROFILE%|\$env:USERPROFILE)(?=$|[\\/])/i, () => homedir()).replace(/^(\$PWD|\$\{PWD\}|%CD%)(?=$|[\\/])/i, () => this.ort)
    if (this.win) roh = roh.replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])\//i, '$1:/') // Git Bash, WSL
    if (!roh || roh.length > 1000 || roh.includes('$') || /^[a-z][a-z0-9+.-]+:\/\//i.test(roh)) return null
    return this.P.isAbsolute(roh) ? roh : this.P.resolve(this.ort, roh)
  }
  private lage(p: string): Treffer | null {
    const abs = this.pfad(p)
    const z = abs && pfadInfo(this.w, abs, 'aendern')
    return z && !z.ok && z.why === 'readonly' ? { satz: z.message, folder: z.folder! } : null
  }
  /** Nur-lesen-Ordner, der unter diesem Pfad liegt oder auf den der Platzhalter passt (rm -r .. / rm -rf ../d?). */
  private darunter(p: string, tief = false): FolderInfo | null {
    const abs = this.pfad(p)
    if (!abs) return null
    const teile = this.P.resolve(abs).split(this.P.sep)
    const i = teile.findIndex((t) => /[*?[{]/.test(t))
    const unter = (d: string): FolderInfo | null => this.gesperrt.find((f) => relIn(d, f.path, this.w.platform) !== null) ?? null
    if (i < 0) return unter(abs)
    const vor = (teile.slice(0, i).join(this.P.sep) || this.P.sep) + (i === 1 ? this.P.sep : '')
    if (tief) return unter(vor)
    const muster = new RegExp('^' + teile[i]!.replace(/\{.*|\[[^\]]*\]?|[*?]|[.+^$()|\\}\]]/g, (z) => (z === '?' ? '.' : /^[*{[]/.test(z) ? '.*' : `\\${z}`)) + '$', this.win ? 'i' : '')
    return this.gesperrt.find((f) => { const r = relIn(vor, f.path, this.w.platform); return !!r && muster.test(r.split(this.P.sep)[0]!) }) ?? null
  }
  private frage(f: FolderInfo | null | undefined): void { if (f) this.unklar ??= f }

  /** Alle Teile der Reihe nach; liefert den Satz, wenn einer erkennbar in einen Nur-lesen-Ordner schreibt. */
  private lauf(cmd: string, sprache: Sprache, tiefe: number): Treffer | null {
    /** Was diese Kette (a | b | c) bisher aufgezaehlt hat. */
    let gezeigt: FolderInfo | null = null
    for (const t of zerlege(cmd, sprache, this.win)) {
      if (t.innen !== undefined) { // ( … ), $( … ), { … }: danach geht es im alten Ordner weiter
        const ort = this.ort
        const n = tiefe < 5 ? this.lauf(t.innen, sprache, tiefe + 1) : (this.frage(this.genannt(t)), null)
        this.ort = ort
        if (n) return n
        continue
      }
      if (!t.nachRohr) gezeigt = null
      for (const z of t.ziele) { const n = NIRGENDS.test(z) ? null : this.lage(z); if (n) return n }
      const { worte, vorspann } = ohneVorspann(t.worte)
      if (vorspann.length) this.frage(vorspann.map((x) => this.lage(x)).find(Boolean)?.folder)
      const programm = programmName(worte[0]?.text ?? '')
      const rest = worte.slice(1).map((x) => x.text)
      if (gezeigt && (NIMMT_AUF.test(programm) || AENDERT.test(programm) || VERSCHIEBT.test(programm)) && !(/^xargs$/i.test(programm) && xargsZeigt(rest))) this.frage(gezeigt)
      const innen = innererBefehl(programm, worte, t.roh)
      if (innen && tiefe < 5) {
        this.frage(innen.davor.map((x) => this.lage(x)).find(Boolean)?.folder)
        const ort = this.ort
        const n = this.lauf(innen.text, innen.sprache, tiefe + 1)
        if (!innen.hier) this.ort = ort
        if (n) return n
        continue
      }
      const schalter = (x: string): boolean => x.startsWith('-') || (this.win && /^\/[a-z?][\w:+-]*$/i.test(x))
      const pfade = rest.filter((x) => !schalter(x))
      if (/^(cd|chdir|pushd|set-location|sl)$/i.test(programm)) {
        if (/^pushd$/i.test(programm)) this.davor.push(this.ort)
        const ziel = rest[0] === '-' ? this.vorher : pfade[0] && this.pfad(pfade[0])
        if (ziel) { this.vorher = this.ort; this.ort = this.P.resolve(ziel) }
        continue
      }
      if (/^popd$/i.test(programm)) { this.ort = this.davor.pop() ?? this.ort; continue }
      for (const z of this.win ? [] : commandWrites(t.roh)) { const n = this.lage(z); if (n) return n } // tee, sed -i, install …
      const n = this.aendert(programm, rest, pfade)
      if (n) return n
      if (KOPIERT.test(programm)) { if (/^(ln|mklink|rsync)$/i.test(programm)) this.frage(this.genannt(t)); continue }
      const anzeige = nurAnzeige(programm, t)
      if (anzeige) { gezeigt ??= this.genannt(t); continue }
      // Laeuft der Teil selbst dort (cd …) oder nennt er den Ordner: nicht klar, was er dort tut
      this.frage(this.lage('.')?.folder ?? this.genannt(t))
    }
    return null
  }

  /** Programme, von denen klar ist, welche ihrer Pfade sie aendern. */
  private aendert(programm: string, rest: string[], alle: string[]): Treffer | null {
    const benannt = (re: RegExp): string[] => rest.flatMap((x, i) => { const m = re.exec(x); return m ? [x.slice(m[0].length) || (rest[i + 1] ?? '')] : [] }).filter(Boolean)
    const text = new Set(benannt(/^-(value|encoding|filter|include|exclude):?/i)) // PowerShell: Inhalt oder Auswahl, kein Pfad
    const pfade = alle.filter((x) => !text.has(x))
    if (AENDERT.test(programm) || VERSCHIEBT.test(programm)) {
      const tief = rest.some((x) => /^\/s$/i.test(x)) // del /s *.log
      const l = [...pfade, ...benannt(/^-(path|literalpath|filepath|destination):/i)]
      for (const [i, p] of l.entries()) {
        const n = this.lage(p)
        if (n) return n
        const nurZiel = VERSCHIEBT.test(programm) && i > 0 && i === l.length - 1
        if (SAMT_INHALT.test(programm) && !nurZiel) this.frage(this.darunter(p, tief))
      }
    }
    if (!KOPIERT.test(programm)) return null
    if (rest.some((x) => /^(\/move?|--remove-source-files)$/i.test(x))) for (const p of pfade) { const n = this.lage(p); if (n) return n }
    const genannt = benannt(/^(-[Dd][Ee][Ss][Tt]\w*:?|-t(?=$|[./\\~])|--target-directory=?)/)
    const ziel = genannt[0] ?? (/^mklink$/i.test(programm) ? pfade[0] : /^robocopy$/i.test(programm) ? pfade[1] : pfade.length > 1 ? pfade[pfade.length - 1] : '.')
    const n = this.lage(ziel ?? '.')
    if (!n && rest.some((x) => /^(\/mir|\/purge|--delete\S*)$/i.test(x))) this.frage(this.darunter(ziel ?? '.'))
    return n
  }

  /** Das Netz: Fuehrt irgendein Stueck des Textes in einen Nur-lesen-Ordner? */
  private genannt(t: Teil): FolderInfo | null {
    let l = stuecke(t, this.win)
    if (l.length > 300) l = l.filter((x) => /[\\/]/.test(x)).slice(0, 1000)
    for (const x of l) { const n = this.lage(x); if (n) return n.folder }
    return null
  }
}

/** xargs mit einem Programm, das nur anzeigt (find … | xargs grep x). */
function xargsZeigt(rest: string[]): boolean {
  const i = rest.findIndex((x) => ZEIGT.test(programmName(x)))
  return i >= 0 && rest.slice(0, i).every((x) => x.startsWith('-') || /^\d+$|^\{\}$/.test(x)) && !ZEIGT_NICHT_NUR.test(' ' + rest.join(' '))
}
