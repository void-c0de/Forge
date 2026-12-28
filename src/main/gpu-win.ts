// Welle 16: Windows - Forge auf der sparsamen Grafik (iGPU) darstellen, damit die grosse Grafikkarte ihren VRAM (fast
// voll mit dem Modell) nicht mit der Oberflaeche teilen muss. Unter Windows lagert ein VRAM-Ueberlauf still in den RAM aus und macht alles
// langsamer. Forge setzt dafuer denselben Wert wie Windows → Einstellungen → Grafik → Forge.exe → „Energiesparen“:
//   HKCU\Software\Microsoft\DirectX\UserGpuPreferences, Wertname = Pfad der Forge.exe, Daten "GpuPreference=1;"
// reg.exe mit vollem System32-Pfad, execFile OHNE Shell (Pfade mit Leerzeichen/Umlauten gehen als ein Argument durch).
// Kein --disable-gpu: das wuerde auch die Vorschau in Software zeichnen. Bewusst OHNE Electron-Import (mit gemocktem execFile testbar).
// Fehler von reg.exe werden nur gemeldet (Ergebnis 'error'), nie geworfen - der Start darf daran nie scheitern.
import { execFile } from 'node:child_process'
import { windowsSystemTool } from '../core/platform'

export const GPU_PREF_KEY = 'HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences'
/** 1 = Energiesparen (iGPU), 2 = Hohe Leistung, 0 = Windows entscheidet. */
export const GPU_PREF_POWER_SAVING = 'GpuPreference=1;'
/** Einmaliger Hinweis nach dem Schreiben (Windows liest den Wert nur beim Programmstart). */
export const GPU_PREF_HINT = 'Forge nutzt ab dem nächsten Start die sparsame Grafik (iGPU) – so bleibt der Grafikspeicher der großen Karte frei für das Modell.'

export type ExecFileLike = (
  file: string,
  args: string[],
  opts: { windowsHide: boolean; timeout: number },
  cb: (err: Error | null, stdout: string, stderr: string) => void
) => void

/** written = Wert neu gesetzt (Hinweis zeigen), unchanged = stimmte schon, removed = beim Ausschalten entfernt,
 *  absent = aus und nichts zu entfernen, skipped = nicht Windows bzw. kein Pfad, error = reg.exe fehlgeschlagen (Start laeuft weiter). */
export type GpuPrefResult = 'written' | 'unchanged' | 'removed' | 'absent' | 'skipped' | 'error'

const defaultExec: ExecFileLike = (file, args, opts, cb) => {
  execFile(file, args, { ...opts, encoding: 'utf8' }, (err, stdout, stderr) => cb(err, String(stdout ?? ''), String(stderr ?? '')))
}

function run(exec: ExecFileLike, file: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    try {
      exec(file, args, { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve({ ok: !err, stdout: stdout ?? '' }))
    } catch {
      resolve({ ok: false, stdout: '' })
    }
  })
}

/**
 * Daten eines REG_SZ-Werts aus der Ausgabe von "reg query <key> /v <name>". null = Wert fehlt/nicht lesbar.
 * Gesucht wird das LETZTE "REG_SZ" der Zeile (der Wertname = Pfad kann theoretisch selbst so heissen); die Daten sind ASCII,
 * Umlaute im Pfad (OEM-Codepage der Ausgabe) stoeren daher nicht.
 */
export function parseRegSz(stdout: string): string | null {
  for (const line of stdout.split(/\r?\n/)) {
    const m = /\s{2,}REG_SZ(?:\s{2,}(.*))?$/.exec(line)
    if (m && line.trim()) {
      const idx = line.lastIndexOf('REG_SZ')
      return line.slice(idx + 'REG_SZ'.length).trim()
    }
  }
  return null
}

/** GpuPreference in den vorhandenen Daten auf 1 setzen, andere Eintraege (z. B. SwapEffectUpgradeEnable=1;) behalten. */
export function withPowerSaving(data: string | null): string {
  const rest = (data ?? '').split(';').map((s) => s.trim()).filter((s) => s && !/^GpuPreference=/i.test(s))
  return [...rest, 'GpuPreference=1'].join(';') + ';'
}

const hasPowerSaving = (data: string | null): boolean => !!data && /(^|;)\s*GpuPreference=1\s*(;|$)/i.test(data)

/**
 * Wert pruefen und nur bei Abweichung schreiben (an) bzw. Forges Wert entfernen (aus). Nur win32, nur fuer die gepackte
 * Forge.exe (im Dev waere execPath die gemeinsame electron.exe) - das prueft der Aufrufer (index.ts, app.isPackaged).
 */
export async function applyWinGpuPreference(o: {
  enabled: boolean
  execPath: string
  platform?: string
  exec?: ExecFileLike
  env?: Record<string, string | undefined>
}): Promise<GpuPrefResult> {
  try {
    if ((o.platform ?? process.platform) !== 'win32') return 'skipped'
    const name = (o.execPath ?? '').trim()
    if (!name || !/^([A-Za-z]:[\\/]|[\\/]{2})/.test(name)) return 'skipped' // nur absolute Windows-Pfade
    const exec = o.exec ?? defaultExec
    const reg = windowsSystemTool('reg', o.env)
    const q = await run(exec, reg, ['query', GPU_PREF_KEY, '/v', name])
    const data = q.ok ? parseRegSz(q.stdout) : null // Exit-Code 1 = Wert/Schluessel fehlt
    if (o.enabled) {
      if (hasPowerSaving(data)) return 'unchanged'
      const w = await run(exec, reg, ['add', GPU_PREF_KEY, '/v', name, '/t', 'REG_SZ', '/d', withPowerSaving(data), '/f'])
      return w.ok ? 'written' : 'error'
    }
    // Aus: nur Forges eigene Wahl (Energiesparen) entfernen; eine andere Wahl des Benutzers (z. B. Hohe Leistung) bleibt.
    if (!hasPowerSaving(data)) return 'absent'
    const rest = (data ?? '').split(';').map((s) => s.trim()).filter((s) => s && !/^GpuPreference=/i.test(s))
    const r = rest.length
      ? await run(exec, reg, ['add', GPU_PREF_KEY, '/v', name, '/t', 'REG_SZ', '/d', rest.join(';') + ';', '/f'])
      : await run(exec, reg, ['delete', GPU_PREF_KEY, '/v', name, '/f'])
    return r.ok ? 'removed' : 'error'
  } catch {
    return 'error'
  }
}
