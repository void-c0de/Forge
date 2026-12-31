// Welle 88 (Schritt 12): Loeschen, Verschieben, Ueberschreiben und Umleiten nach ausserhalb des Projekts fragt - in jedem Modus.
// Tabellentest ohne Modell und ohne Ausfuehrung: Die Befehle werden nur zerlegt, geprueft wird die Entscheidung. Je Shell 20 Befehle mit
// erkennbarem Schreiben nach aussen (alle fragen) und 40 aus dem Alltag (keiner fragt). Erfundene Pfade; laeuft auf jedem System gleich.
import { describe, expect, it } from 'vitest'
import { mitNamen, type OrdnerFs, type OrdnerSatz } from '../src/core/ordner'
import { befehlAussen } from '../src/core/tools/befehl-aussen'

const fs: OrdnerFs = { realpath: (x) => x, exists: () => true }
const satz = (platform: NodeJS.Platform, app: string, lib: string, home: string, temp: string[]): OrdnerSatz => ({ cwd: app, platform, fs, home, temp, list: () => mitNamen([{ path: app, access: 'aendern' }, { path: lib, access: 'aendern' }], () => false, platform) })
const linux = satz('linux', '/p/app', '/p/lib', '/home/u', ['/tmp', '/var/tmp'])
const win = satz('win32', 'C:\\p\\app', 'C:\\p\\lib', 'C:\\Users\\u', ['C:\\Users\\u\\AppData\\Local\\Temp'])
const ziele = (s: OrdnerSatz, command: string): string[] => befehlAussen(s, 'run_command', { command }).map((z) => z.pfad)

const SH_AUSSEN = [
  'rm -rf ../andere', 'rm -rf /', 'rm -rf ~', 'rm -rf ~/Dokumente/alt', 'rm -rf $HOME', 'rm /home/u/notiz.txt', 'mv src/a.ts /home/u/a.ts', 'mv ../andere/x .',
  'echo x > /home/u/aus.txt', 'echo x >> ../andere/log.txt', 'cp -r dist /srv/www', 'cd .. && rm -rf andere', 'bash -c "rm -rf /home/u/alt"', 'sudo rm -rf /var/lib/dienst',
  'find /home/u/alt -name "*.log" -delete', 'rm -rf ../*', 'npm run build && rm -rf ~/alt', 'rsync -a --delete dist/ /srv/www/', 'truncate -s 0 /home/u/log.txt', 'mkfs.ext4 /dev/sdb1'
]
const SH_INNEN = [
  'npm install', 'npm ci', 'npm run build', 'npm test', 'npx vitest run', 'rm -rf node_modules', 'rm -rf node_modules dist .cache', 'rm -rf ./build', 'rm -f src/*.js.map', 'rm -rf /tmp/forge-test',
  'rm -rf /tmp/a /var/tmp/b', 'mkdir -p dist && cp -r public/* dist/', 'mv a.txt b.txt', 'cp .env.example .env', 'echo x > aus.txt', 'echo dist >> .gitignore', 'npm test > /dev/null 2>&1', 'npm test 2>/dev/null',
  "cat > src/x.sh <<'EOF'\nrm -rf /\necho x > /etc/x\nEOF", 'echo "rm -rf /" > aufraeumen.sh', 'grep -rn "rm -rf /" .', 'git commit -m "räumt > /etc auf"', 'cd src && rm -rf ../dist', 'cd /tmp && rm -rf x',
  'rm -rf "$TMPDIR/x"', 'rm -rf "$(mktemp -d)"', 'cd "$(mktemp -d)" && rm -rf ../x', 'find . -name "*.pyc" -delete', 'find /tmp/x -type f -delete', 'pip install -r requirements.txt', 'cargo clean', 'git clean -fdx',
  'tar -xzf a.tgz -C /tmp/x', 'cp -r ../andere/lib ./lib', 'rm -rf ../lib/dist', 'echo x > ../lib/a.txt', 'python3 skript.py > aus.txt 2>&1', 'rm -rf $ZIEL', "sed -i 's/a/b/' src/a.ts", 'mv dist /tmp/dist-alt'
]
const CMD_AUSSEN = [
  'del C:\\Users\\u\\notiz.txt', 'del /s /q C:\\Users\\u\\alt\\*', 'rd /s /q ..\\andere', 'rmdir /s /q C:\\', 'rd /s /q %USERPROFILE%', 'move src\\a.ts C:\\Users\\u\\a.ts', 'move ..\\andere\\x .',
  'echo x > C:\\Users\\u\\aus.txt', 'echo x >> ..\\andere\\log.txt', 'copy /y a.txt C:\\Users\\u\\a.txt', 'xcopy dist D:\\www /e /y', 'robocopy dist D:\\www /mir', 'cd .. && rd /s /q andere',
  'cd /d D:\\daten && del /q *.*', 'cmd /c "del C:\\Users\\u\\x.txt"', 'erase \\\\rechner\\freigabe\\x.txt', 'type nul > C:\\Users\\u\\leer.txt', 'if exist ..\\andere rd /s /q ..\\andere',
  'npm run build & del ..\\andere\\x', 'format D: /q'
]
const CMD_INNEN = [
  'npm install', 'npm ci', 'npm run build', 'npm test', 'rd /s /q node_modules', 'rmdir /s /q dist', 'del /s /q dist\\*', 'del /q *.log', 'if exist dist rd /s /q dist', 'del "%TEMP%\\x.txt"',
  'rd /s /q %TEMP%\\forge-test', 'del C:\\Users\\u\\AppData\\Local\\Temp\\x.txt', 'echo x > aus.txt', 'echo dist >> .gitignore', 'npm test > nul 2>&1', 'npm test 2>nul', 'type nul > src\\leer.txt',
  'copy .env.example .env', 'copy /y a.txt b.txt', 'move a.txt b.txt', 'xcopy public dist /e /i /y', 'robocopy public dist /mir', 'mkdir dist', 'cd src && del /q *.map', 'cd /d %TEMP% && del /q x', 'dir /s /b',
  'type C:\\Users\\u\\x.txt', 'copy ..\\andere\\a.txt .', 'xcopy ..\\andere\\lib lib /e /i', 'del ..\\lib\\dist\\a.js', 'echo x > ..\\lib\\a.txt', 'git commit -m "räumt > auf"', 'node skript.js > aus.txt',
  'pip install -r requirements.txt', 'cargo clean', 'git clean -fdx', 'echo del C:\\x > aufraeumen.bat', 'for %f in (*.tmp) do del %f', 'ren a.txt b.txt', 'call npm run clean'
]
const PS_AUSSEN = [
  'Remove-Item -Recurse -Force C:\\Users\\u\\alt', 'Remove-Item C:\\Users\\u\\notiz.txt', 'Remove-Item -Path ..\\andere -Recurse', "Remove-Item -LiteralPath 'C:\\Users\\u\\alt ordner\\x' -Force", 'rm -r -fo ~\\alt',
  'ri ~ -Recurse', 'Remove-Item $env:USERPROFILE -Recurse', 'Remove-Item C:\\ -Recurse -Force', 'Move-Item src\\a.ts C:\\Users\\u\\a.ts', 'Move-Item -Path ..\\andere\\x -Destination .',
  'Copy-Item dist D:\\www -Recurse -Force', 'Set-Content -Path C:\\Users\\u\\aus.txt -Value x', 'Out-File -FilePath ..\\andere\\log.txt -InputObject x', '"x" | Out-File C:\\Users\\u\\aus.txt',
  'Write-Output x > C:\\Users\\u\\aus.txt', 'Add-Content ..\\andere\\log.txt "x"', 'cd ..; Remove-Item andere -Recurse', 'powershell -Command "Remove-Item C:\\Users\\u\\alt -Recurse"',
  'Get-ChildItem C:\\Users\\u\\alt -Recurse | Remove-Item -Force', 'Clear-Content C:\\Users\\u\\log.txt'
]
const PS_INNEN = [
  'npm install', 'npm run build', 'npm test', 'Remove-Item -Recurse -Force node_modules', 'Remove-Item -Recurse -Force .\\dist', 'rm -r -fo dist', 'Remove-Item dist, build -Recurse -Force', 'Remove-Item "$env:TEMP\\x" -Recurse',
  'Remove-Item $env:TEMP\\forge-test -Recurse -Force', 'Remove-Item C:\\Users\\u\\AppData\\Local\\Temp\\x -Recurse', 'if (Test-Path dist) { Remove-Item dist -Recurse }', 'Get-ChildItem -Recurse -Filter *.log | Remove-Item',
  'Get-ChildItem . -Recurse -Include *.tmp | Remove-Item -Force', 'New-Item -ItemType Directory -Force dist', 'Copy-Item .env.example .env', 'Copy-Item public\\* dist -Recurse', 'Move-Item a.txt b.txt', 'Rename-Item a.txt b.txt',
  'Set-Content -Path aus.txt -Value "C:\\Users\\u\\x"', "Set-Content aus.txt -Value 'rm -rf /'", 'Out-File -FilePath log.txt -InputObject x', 'npm test | Out-Null', 'npm test > $null', 'npm test 2>&1 | Tee-Object build.log',
  'npm test *> aus.log', 'Write-Output x > aus.txt', 'Add-Content .gitignore "dist"', 'Get-Content C:\\Users\\u\\x.txt', 'Copy-Item ..\\andere\\a.txt .', 'Remove-Item ..\\lib\\dist -Recurse', 'Set-Content ..\\lib\\a.txt x',
  'cd src; Remove-Item *.map', 'Set-Location $env:TEMP; Remove-Item x -Recurse', 'Write-Output "Remove-Item C:\\ -Recurse"', "git commit -m 'räumt > auf'", 'cargo clean', 'node skript.js > aus.txt', 'Clear-Content log.txt',
  'Remove-Item -Path dist -Recurse -ErrorAction SilentlyContinue', 'powershell -NoProfile -Command "Remove-Item dist -Recurse"'
]

describe('w88: Befehle, die erkennbar nach aussen schreiben, fragen', () => {
  for (const [name, s, aussen, innen] of [['sh', linux, SH_AUSSEN, SH_INNEN], ['cmd', win, CMD_AUSSEN, CMD_INNEN], ['PowerShell', win, PS_AUSSEN, PS_INNEN]] as const) {
    it(`${name}: 20 von 20 nach aussen fragen`, () => {
      expect(aussen).toHaveLength(20)
      expect(aussen.filter((c) => ziele(s, c).length === 0)).toEqual([])
    })
    it(`${name}: 0 von 40 im Projekt, im Temp-Ordner oder nicht aufloesbar fragen`, () => {
      expect(innen).toHaveLength(40)
      expect(innen.filter((c) => ziele(s, c).length > 0).map((c) => `${c} -> ${ziele(s, c).join(', ')}`)).toEqual([])
    })
  }
  it('nennt das Ziel: Wurzel und Heimordner woertlich, sonst den Pfad', () => {
    expect(ziele(linux, 'rm -rf /')).toEqual(['/'])
    expect(ziele(linux, 'rm -rf ~')).toEqual(['/home/u'])
    expect(ziele(linux, 'rm -rf ../andere build')).toEqual(['/p/andere'])
    expect(ziele(win, 'rd /s /q %USERPROFILE%')).toEqual(['C:\\Users\\u'])
    expect(ziele(win, 'del /s /q C:\\Users\\u\\alt\\*')).toEqual(['C:\\Users\\u\\alt'])
    expect(ziele(linux, 'echo a > /home/u/a; echo b > /home/u/a')).toEqual(['/home/u/a'])
  })
  it('rohe Laufwerke: kurze feste Liste', () => {
    for (const c of ['mkfs.ext4 /dev/sdb1', 'sudo mkfs -t ext4 /dev/sdb1', 'dd if=abbild.iso of=/dev/sdb bs=4M', 'wipefs -a /dev/sdb', 'parted /dev/sdb mklabel gpt']) expect(befehlAussen(linux, 'run_command', { command: c }).map((z) => z.art), c).toEqual(['laufwerk'])
    for (const c of ['format D: /q', 'diskpart /s skript.txt', 'Format-Volume -DriveLetter D', 'Clear-Disk -Number 1 -RemoveData', 'dd if=abbild.iso of=\\\\.\\PhysicalDrive1']) expect(befehlAussen(win, 'run_command', { command: c }).map((z) => z.art), c).toEqual(['laufwerk'])
    for (const c of ['dd if=/dev/zero of=test.bin bs=1M count=1', 'npm run format', 'npx prettier --write .', 'git format-patch -1']) expect(befehlAussen(linux, 'run_command', { command: c }), c).toEqual([])
    for (const c of ['npm run format', 'cargo fmt', 'echo format D:']) expect(befehlAussen(win, 'run_command', { command: c }), c).toEqual([])
  })
  it('Vorspann, Klammern, Ketten, lange Pfade', () => {
    expect(ziele(linux, 'sudo -u root rm -rf /srv/x')).toEqual(['/srv/x'])
    expect(ziele(linux, "sed -i 's/a/b/' /etc/hosts")).toEqual(['/etc/hosts'])
    expect(ziele(linux, "perl -pi -e 's/a/b/' /etc/hosts src/a.txt")).toEqual(['/etc/hosts'])
    expect(ziele(linux, 'rm -rf ../{a,b}/dist')).toEqual(['/p/a/dist', '/p/b/dist'])
    expect(ziele(linux, 'ls /srv/alt | xargs rm -rf')).toEqual(['/srv/alt'])
    expect(ziele(linux, 'pushd /srv && rm -rf x; popd; rm -rf y')).toEqual(['/srv/x'])
    expect(ziele(linux, 'mv -t /srv a b')).toEqual(['/srv'])
    expect(ziele(win, 'del \\\\?\\C:\\Users\\u\\x')).toEqual(['C:\\Users\\u\\x'])
    expect(ziele(win, 'rm -rf /c/Users/u/alt')).toEqual(['c:\\Users\\u\\alt'])
    expect(ziele(win, 'Remove-Item -Path C:\\Users\\u\\x,C:\\Users\\u\\y')).toEqual(['C:\\Users\\u\\x', 'C:\\Users\\u\\y'])
    expect(ziele(win, 'copy /y a.txt D:')).toEqual(['D:\\'])
  })
  it('gilt auch fuer run_background und verify mit eigenem Befehl; andere Werkzeuge nennen keinen Befehl', () => {
    expect(befehlAussen(linux, 'run_background', { command: 'rm -rf ~/alt' })).toHaveLength(1)
    expect(befehlAussen(linux, 'verify', { target: 'rm -rf ~/alt' })).toHaveLength(1)
    expect(befehlAussen(linux, 'write_file', { path: '/home/u/x', content: 'rm -rf ~' })).toEqual([])
    expect(befehlAussen('/p/app', 'run_command', { command: 'rm -rf ~/alt' })).toEqual([])
  })
})
