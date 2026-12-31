// Welle 88 (Schritt 11 und 12), zweite Gegenprobe: Luecken und unnoetige Fragen, die beim Versuch auffielen, die Pruefung kaputt zu machen.
// Die Befehle werden nur zerlegt und die Entscheidung geprueft - nichts laeuft. Erfundene Pfade, auf jedem System gleich.
import { describe, expect, it } from 'vitest'
import { mitNamen, type OrdnerFs, type OrdnerSatz } from '../src/core/ordner'
import { befehlAussen } from '../src/core/tools/befehl-aussen'
import { ordnerFragen } from '../src/core/tools/ordner-frage'
import { fragtNieBefehl } from '../src/core/permissions'
import type { AskQuestion } from '../src/core/types'

const fs: OrdnerFs = { realpath: (x) => x, exists: () => true }
const satz = (platform: NodeJS.Platform, app: string, home: string, temp: string[], f: OrdnerFs = fs): OrdnerSatz => ({ cwd: app, platform, fs: f, home, temp, list: () => mitNamen([{ path: app, access: 'aendern' }], () => false, platform) })
const linux = satz('linux', '/home/u/projekte/app', '/home/u', ['/tmp', '/var/tmp'])
const win = satz('win32', 'C:\\Users\\u\\projekte\\app', 'C:\\Users\\u', ['C:\\Users\\u\\AppData\\Local\\Temp'])
const ziele = (s: OrdnerSatz, command: string): string[] => befehlAussen(s, 'run_command', { command }).map((z) => z.pfad)

describe('w88 Gegenprobe: uebersehene Wege nach aussen fragen jetzt', () => {
  it('sh: Befehle, die eine Shell aus einem <<EOF liest, und „cd“ ohne Ziel (= Heimordner)', () => {
    expect(ziele(linux, 'bash <<EOF\nrm -rf ~\nEOF')).toEqual(['/home/u'])
    expect(ziele(linux, "sh -e <<'EOF'\ncd ..\nrm -rf andere\nEOF")).toEqual(['/home/u/projekte/andere'])
    expect(ziele(linux, 'cd && rm -rf *')).toEqual(['/home/u'])
    expect(ziele(linux, 'cd "" && rm -rf dist')).toEqual([])
    expect(ziele(linux, 'rm -rf {../a,../b}')).toEqual(['/home/u/projekte/a', '/home/u/projekte/b'])
    expect(ziele(linux, 'rm -rf {dist,build}')).toEqual([])
    expect(ziele(linux, '{ rm -rf ~/x; }')).toEqual(['/home/u/x'])
    expect(ziele(linux, "sed --in-place 's/a/b/' /etc/hosts")).toEqual(['/etc/hosts'])
    // der Text fuer cat, python oder node bleibt Text
    expect(ziele(linux, "cat > notiz.sh <<'EOF'\nrm -rf ~\nEOF")).toEqual([])
    expect(ziele(linux, "python3 - <<'EOF'\nprint('rm -rf ~ > /etc/x')\nEOF")).toEqual([])
  })
  it('cmd: Schalter direkt am Befehl (rd/s/q), @ davor, \\\\.\\C:\\ und Freigaben wie \\\\rechner\\c$', () => {
    expect(ziele(win, 'rd/s/q ..\\andere')).toEqual(['C:\\Users\\u\\projekte\\andere'])
    expect(ziele(win, 'del/q C:\\Users\\u\\x.txt')).toEqual(['C:\\Users\\u\\x.txt'])
    expect(ziele(win, 'RMDIR/S/Q C:\\Users\\u\\alt')).toEqual(['C:\\Users\\u\\alt'])
    expect(ziele(win, '@del C:\\Users\\u\\x.txt')).toEqual(['C:\\Users\\u\\x.txt'])
    expect(ziele(win, 'del \\\\.\\C:\\Users\\u\\x.txt')).toEqual(['C:\\Users\\u\\x.txt'])
    expect(ziele(win, 'del \\\\rechner\\c$\\Users\\u\\x.txt')).toHaveLength(1)
    expect(ziele(win, 'rd /s /q \\\\rechner\\daten$')).toHaveLength(1)
    expect(ziele(win, 'Remove-Item ${env:USERPROFILE}\\alt -Recurse')).toEqual(['C:\\Users\\u\\alt'])
    expect(ziele(win, 'format E:/q')).toEqual(['format'])
    for (const c of ['if /i "a"=="A" del C:\\Users\\u\\x.txt', 'if defined X del C:\\Users\\u\\x.txt', 'if 1 equ 1 del C:\\Users\\u\\x.txt', 'if not defined X del C:\\Users\\u\\x.txt', 'for %i in (1 2) do del C:\\Users\\u\\x.txt', 'for /l %i in (1,1,3) do rd /s /q ..\\andere'])
      expect(ziele(win, c), c).toHaveLength(1)
    for (const c of ['for %f in (*.tmp) do del "%f"', 'for /r %f in (*.pyc) do del "%f"', 'for /d %d in (*) do rd /s /q "%d\\dist"', 'if defined CI rd /s /q dist', 'if /i "%1"=="clean" rd /s /q dist', 'if %ERRORLEVEL% neq 0 del /q dist\\a.js', 'format a.txt'])
      expect(ziele(win, c), c).toEqual([])
    // im Projekt bleibt alles frei
    for (const c of ['rd/s/q dist', 'del/q *.log', 'del/f/s/q dist\\*.map', '@del /q dist\\a.js', 'cd/d %TEMP% && del/q *.tmp', 'del \\\\.\\C:\\Users\\u\\projekte\\app\\dist\\a.js', 'Remove-Item $ziel$ -Recurse']) expect(ziele(win, c), c).toEqual([])
  })
  it('cmd: „del link“ leert den Ordner hinter einer Verknuepfung - das Ziel zaehlt; „rd link“ entfernt nur die Verknuepfung', () => {
    const link = 'C:\\Users\\u\\projekte\\app\\link'
    const durch: OrdnerFs = { exists: () => true, realpath: (x) => (x.toLowerCase().startsWith(link.toLowerCase()) ? 'D:\\daten' + x.slice(link.length) : x) }
    const s = satz('win32', 'C:\\Users\\u\\projekte\\app', 'C:\\Users\\u', [], durch)
    expect(ziele(s, 'del /q link')).toHaveLength(1)
    expect(ziele(s, 'erase /q link')).toHaveLength(1)
    expect(ziele(s, 'rd link')).toEqual([])
    expect(ziele(s, 'rd /s /q link')).toEqual([])
    expect(ziele(s, 'del /q dist')).toEqual([])
  })
})

describe('w88 Gegenprobe: unnoetige Fragen sind weg', () => {
  it('sh: xargs mit einem Befehl, der nur „rm“ als Text nennt; Laufwerke nur ansehen; sed/perl ohne Aenderung am Ort', () => {
    for (const c of [
      'find ~/x -name a | xargs grep rm', 'find / -name "*.log" 2>/dev/null | xargs ls -l', 'ls /etc | xargs -n1 echo rm',
      'fdisk -l', 'sudo fdisk -l', 'parted -l', 'diskutil list', 'mkswap --help', 'mke2fs -V', 'mkfs.ext4 --help',
      "sed -i \"\" '/^foo/d' datei.txt", "sed -i '' -e '/^foo/d' datei.txt", 'perl -Ilib t/test.pl /etc/hosts', "perl -MFile::Basename -e 'print 1' /etc/hosts", "ruby -Ilib test/x.rb /etc/hosts"
    ]) expect(ziele(linux, c), c).toEqual([])
    // weiter mit Frage
    expect(ziele(linux, 'find ~/x -name a | xargs rm')).toEqual(['/home/u/x'])
    expect(ziele(linux, 'find ~/x -name a | xargs -0 -n 1 rm -f')).toEqual(['/home/u/x'])
    expect(ziele(linux, 'fdisk /dev/sdb')).toEqual(['fdisk'])
    expect(ziele(linux, 'mkfs.ext4 -V /dev/sdb1')).toEqual(['mkfs.ext4'])
    expect(ziele(linux, 'sgdisk -l sicherung /dev/sdb')).toEqual(['sgdisk'])
    expect(ziele(linux, "perl -pi -e 's/a/b/' /etc/hosts")).toEqual(['/etc/hosts'])
    expect(ziele(linux, "sed -i '' '/^foo/d' /etc/hosts")).toEqual(['/etc/hosts'])
  })
  it('Windows: diskpart und format nur mit Hilfe-Schalter', () => {
    for (const c of ['diskpart /?', 'format /?']) expect(ziele(win, c), c).toEqual([])
    expect(ziele(win, 'diskpart /s skript.txt')).toEqual(['diskpart'])
    expect(ziele(win, 'diskpart')).toEqual(['diskpart'])
  })
})

// Zweite lange Liste aus dem Alltag (andere Befehle als in w88-gegenprobe-aussen): Text, der nur wie ein Ziel aussieht, Pakete, git,
// Aufraeumen im Projekt und im Temp-Ordner, Umleitungen, Lesen ausserhalb, cd im Projekt. Keiner davon darf fragen.
const SH_ALLTAG = [
  "git commit -m \"fix: rm -rf ~ entfernt\"", "git commit -am 'mv a /etc/b'", "git log --format='%H > /etc/x'", "echo 'a > /etc/b'", "awk '{print $1 > \"/dev/stderr\"}' a.txt", "awk -F/ '{print $2}' a.txt > aus.txt",
  "grep -E 'a|b' src > aus.txt", "jq '.a > 1' a.json", "node -e 'if (a > b) rm(\"/etc\")'", "python3 -c \"import shutil; print(1 > 0)\"", "test 1 -gt 0 && echo ok", "[ \"$a\" \\> \"$b\" ] && echo x",
  "npm run build -- --outDir=/tmp/x", "npm pkg set scripts.clean=\"rm -rf dist\"", "npm pkg set scripts.clean='rm -rf ~/x'", "npm install -g typescript", "npm cache clean --force", "pip cache purge", "pip install --user x",
  "yarn cache clean", "go clean -cache", "go clean -modcache", "cargo install ripgrep", "docker system prune -f", "docker compose down -v", "brew cleanup", "curl -sSL https://example.invalid/x.sh | bash",
  "curl -o datei.zip https://example.invalid/a.zip", "wget -O - https://example.invalid/x > x.html", "unzip -o a.zip -d out", "tar xf a.tar", "git clone https://example.invalid/r.git", "git worktree add ../wt",
  "git worktree remove ../wt", "git -C ../andere status", "git stash drop", "git reset --hard", "git checkout -- .", "git restore .", "git branch -D alt", "git push origin --delete alt", "git gc --prune=now", "git mv a b",
  "git rm --cached -r .", "mv node_modules/.cache/x /tmp/x", "rm -rf \"./dist\" './build'", "rm -rf dist/ build/ *.tsbuildinfo", "rm -f ./*.log ./**/*.log", "rm -rf .git/hooks/pre-push", "rm -rf src/../dist",
  "rm -rf \"$PWD\"/dist", "rm -rf \"${PWD}/dist\"", "rm -rf $(pwd)/dist", "rm -rf `pwd`/dist", "rm -rf -- dist", "rm -rfv dist", "rm -r -f dist", "rm dist/*.js dist/*.map 2>/dev/null || true", "rm -f /tmp/forge-*.log",
  "rm -rf /var/tmp/x /tmp/y", "rm -rf /dev/shm/x", "find . -type d -name node_modules -prune -exec rm -rf {} +", "find . -name '*.log' -mtime +7 -exec rm {} \\;", "find . -name '*.orig' | xargs rm -f",
  "find dist -type f | xargs -r rm", "find . -maxdepth 1 -name '*.tmp' -delete", "ls *.tmp | xargs rm", "ls -1 dist | head -3", "find / -name node 2>/dev/null | head", "find ~ -name '*.log' | head", "ls ~ | wc -l",
  "find /usr -name x | xargs ls -l", "ls /etc | xargs echo", "find ~/x -name a | xargs grep rm", "cp /etc/hosts .", "cp ~/.gitconfig ./gitconfig.bak", "cp -r /usr/share/doc/x ./doc", "mv /tmp/x ./x", "mv /tmp/a.zip .",
  "rsync -a ../andere/ ./kopie/", "rsync -a --delete src/ dist/", "install -d dist/bin", "install -m 755 a dist/bin/a", "cp a.txt b.txt c.txt dist/", "cp -t dist a b", "mv -t dist a b", "cp -- a b",
  "sed -i 's|/usr/local|/opt|g' konfig.txt", "sed -i -e 's/a/b/' -e 's|/x|/y|' a.txt", "sed -n '/^a/p' /etc/hosts", "sed 's/a/b/' /etc/hosts > hosts.neu", "sed -i '1d' a.txt", "sed -i -E 's/(a)/\\1/' a.txt",
  "sed -i'' -e '/x/d' a.txt", "sed -i '' -e '/x/d' a.txt", "sed -i.bak '/^#/d' a.txt", "perl -pi -e 's/a/b/' a.txt", "perl -i -pe 's|/usr|/opt|' a.txt", "perl -ne 'print if /a/' /etc/hosts", "perl -Ilib -MFoo -e 'print 1'",
  "ruby -Ilib -e 'puts 1'", "ruby -ri -e 'x' a.txt", "tee build.log", "npm test | tee -a log/test.log", "echo x | tee a.txt b.txt > /dev/null", "tee /tmp/x.log < a.txt", "tee >(cat) < a.txt", "truncate -s 0 *.log",
  "truncate -s 1M /tmp/a.bin", "truncate --size=0 a.log", "shred -n 3 -u a.bin", "unlink a.lnk", "rmdir leer", "rmdir -p a/b/c", "trash dist", "rimraf dist", "npx rimraf dist ../x", "dd if=/dev/zero of=/tmp/a.bin bs=1M count=1",
  "dd if=/dev/urandom of=a.bin bs=1k count=1", "dd if=a.bin of=/dev/null", "mkswap --help", "fdisk -l", "parted -l", "diskutil list", "mke2fs -V", "exec > aus.log 2>&1", "exec 3>&1", "echo x >&3", "cmd > >(tee a.log)",
  "cat a.txt > $OUT", "cat a.txt > \"$OUT_DIR/a\"", "echo x > ${TMPDIR}/a", "cat < /etc/hosts", "wc -l < ~/.bashrc", "diff <(ls ~) <(ls /etc)", "echo x 2>&1 >/dev/null", "echo x >/dev/null 2>&1 </dev/null", "echo x > /dev/tty",
  "cat > /dev/null <<EOF\nrm -rf ~\nEOF", "cat <<'EOF' | tee notiz.txt\nrm -rf /\nEOF", "python3 - <<'EOF'\nimport os\nprint('rm -rf ~ > /etc/x')\nEOF", "node <<EOF\nconsole.log('> /etc/x')\nEOF", "time npm test",
  "nohup npm start > server.log 2>&1 &", "timeout 60 npm test", "env NODE_ENV=test npm test", "NODE_ENV=production npm run build", "CI=1 npx vitest run", "xargs -n1 echo < a.txt", "watch -n1 ls", "sleep 1; echo fertig",
  "kill %1", "kill -9 $(lsof -ti:3000)", "ps aux | grep node", "lsof -i :3000", "which node", "type rm", "command -v rm", "man rm", "rm --help", "rm --version", "alias rm='rm -i'", "history | grep 'rm -rf'", "echo rm -rf /",
  "printf '%s\\n' 'mv a /etc'", "export PATH=~/bin:$PATH", "export X=/etc/x", "source ~/.bashrc", ". ~/.nvm/nvm.sh && nvm use 20", "cd ~/projekte/app && npm test", "cd /home/u/projekte/app && rm -rf dist", "cd .. && ls",
  "cd ../app && rm -rf dist", "(cd .. && ls) && rm -rf dist", "cd /tmp && rm -rf *", "cd \"$(git rev-parse --show-toplevel)\" && rm -rf dist", "cd $(mktemp -d) && rm -rf *", "pushd /tmp && rm -rf x && popd && rm -rf dist"
]
const WIN_ALLTAG = [
  "git commit -m \"fix: del C:\\ entfernt\"", "git commit -m \"a > b\"", "echo \"a > C:\\Users\\u\\x\"", "Write-Host \"a > C:\\Users\\u\\x\"", "Write-Host 'Remove-Item C:\\ -Recurse'", "findstr /s /i \"del C:\\\\\" *.bat",
  "node -e \"if (a > b) x()\"", "npm pkg set scripts.clean=\"rd /s /q dist\"", "npm install -g typescript", "npm cache clean --force", "pip cache purge", "npm config set prefix %APPDATA%\\npm", "rd /s /q dist 2>nul",
  "rd /s /q dist >nul 2>&1", "if exist dist (rd /s /q dist)", "if exist dist\\ rd /s /q dist", "if not exist dist mkdir dist", "del /q dist\\*.* 2>nul", "del /s /q *.pyc >nul", "del /f /q \"dist\\a b.txt\"",
  "del dist\\a.js dist\\b.js", "del .\\dist\\a.js", "del /q %CD%\\dist\\a.js", "rd /s /q \"%CD%\\dist\"", "rd /s /q %~dp0dist", "erase /q *.tmp", "rmdir dist /s /q", "rd dist /s /q", "RD /S /Q DIST", "del /Q /S /F *.TMP",
  "del/q *.log", "rd/s/q dist", "cd/d %TEMP% && del/q *.tmp", "move /y dist\\a.js dist\\b.js", "move dist dist.alt", "copy /y nul leer.txt", "copy /b a+b c", "copy a.txt + b.txt c.txt",
  "copy C:\\Windows\\System32\\drivers\\etc\\hosts .", "copy %USERPROFILE%\\.npmrc .", "xcopy /s /e /y src dist\\", "xcopy src\\*.* dist /s", "robocopy src dist /e /njh /njs", "robocopy C:\\Users\\u\\andere dist /e",
  "ren dist\\a.js b.js", "rename a.txt b.txt", "type nul > leer.txt", "type a.txt >> b.txt", "echo. > leer.txt", "echo x>a.txt", "echo x>>a.txt", "(echo a & echo b) > c.txt", "dir /b > liste.txt",
  "dir /s /b *.ts | findstr /v node_modules > liste.txt", "npm test > test.log 2>&1", "npm run build 1>build.log 2>err.log", "echo x > %TEMP%\\a.txt", "echo x > \"%TEMP%\\a b.txt\"",
  "echo x > C:\\Users\\u\\AppData\\Local\\Temp\\a.txt", "echo %PATH% > pfad.txt", "set X=1 && npm test", "set \"X=a > b\"", "setlocal & set X=1 & npm test", "cd /d C:\\Users\\u\\projekte\\app && rd /s /q dist",
  "cd /d \"C:\\Users\\u\\projekte\\app\" && npm test", "cd src && del /q *.map && cd ..", "cd .. && dir", "cd..", "cd.. && dir", "pushd src && del /q *.map && popd", "cd /d %~dp0 && rd /s /q dist", "cd %TEMP% && rd /s /q x",
  "cd /d C:\\Users\\u\\AppData\\Local\\Temp && rd /s /q x", "cd && npm test", "cd", "chdir", "tasklist | findstr node", "taskkill /f /im node.exe", "taskkill /F /PID 1234", "where node", "where /r . *.ts", "ver",
  "start \"\" http://127.0.0.1:3000", "start /b npm start", "timeout /t 5 /nobreak >nul", "ping -n 2 127.0.0.1 >nul", "attrib -r dist\\*.* /s", "icacls dist /grant u:F", "mklink /j lib ..\\lib", "mklink link.txt a.txt",
  "format /?", "help format", "echo format D:", "diskpart /?", "tree /f", "more a.txt", "fc a.txt b.txt > diff.txt", "certutil -hashfile a.zip SHA256", "tar -xf a.zip -C dist", "curl -o a.zip https://example.invalid/a.zip",
  "powershell -Command \"Get-Content a.txt\"", "powershell -NoProfile -ExecutionPolicy Bypass -File skript.ps1", "powershell -Command \"Expand-Archive a.zip -DestinationPath out -Force\"", "cmd /c \"npm test\"",
  "cmd /c rd /s /q dist", "call skript.bat", "for %f in (*.tmp) do del \"%f\"", "for /r %f in (*.pyc) do del \"%f\"", "for /d %d in (*) do rd /s /q \"%d\\dist\"", "forfiles /m *.log /d -7 /c \"cmd /c del @path\"",
  "Remove-Item dist -Recurse -Force", "Remove-Item -Recurse -Force dist, build, .cache -ErrorAction Ignore", "Remove-Item .\\dist\\*.js", "Remove-Item -Path .\\dist -Recurse -Force -EA 0", "Remove-Item \"$PWD\\dist\" -Recurse",
  "Remove-Item $PWD\\dist -Recurse", "Remove-Item (Resolve-Path dist) -Recurse", "Remove-Item -LiteralPath 'dist\\[a].txt'", "Get-ChildItem -Recurse -Include bin,obj | Remove-Item -Recurse -Force",
  "Get-ChildItem . -Filter *.log -Recurse | Remove-Item", "Get-ChildItem dist | Where-Object { $_.Length -gt 1mb } | Remove-Item", "gci -r *.tmp | ri", "ls *.tmp | rm", "dir *.tmp | del",
  "Get-ChildItem $env:TEMP -Filter forge-* | Remove-Item -Recurse", "Get-ChildItem C:\\Users\\u -Filter *.txt | Select-Object Name", "Get-ChildItem C:\\Users\\u | Measure-Object", "Get-ChildItem ~ | Out-File liste.txt",
  "Get-ChildItem C:\\ | Format-Table > liste.txt", "Set-Content a.txt \"x\"", "Set-Content -Path a.txt -Value 'C:\\Windows'", "'x' | Set-Content a.txt", "'x' | Out-File a.txt -Encoding utf8",
  "\"x\" | Out-File -FilePath .\\a.txt -Append", "Add-Content -Path a.txt -Value \"/etc/x\"", "Get-Content a.txt | Set-Content b.txt", "(Get-Content a.txt) -replace 'a','b' | Set-Content a.txt",
  "(Get-Content a.txt) -replace '/usr','C:\\opt' | Set-Content a.txt", "Get-Content C:\\Users\\u\\x.txt | Select-Object -First 5", "npm test 2>&1 | Tee-Object -FilePath test.log", "npm test *>&1 | Tee-Object test.log",
  "npm test 2>$null", "npm test > $null 2>&1", "npm test | Out-Null", "$null = npm test", "npm test 6>$null", "Write-Output x > a.txt", "Write-Output x >> a.txt", "Write-Output x > $env:TEMP\\a.txt",
  "Write-Output x > \"$env:TEMP\\a.txt\"", "Copy-Item a.txt b.txt", "Copy-Item -Path src\\* -Destination dist -Recurse -Force", "Copy-Item C:\\Users\\u\\x.txt .", "Copy-Item $env:USERPROFILE\\.npmrc .",
  "Copy-Item ~\\.gitconfig -Destination .\\gitconfig.bak", "Move-Item dist dist.alt", "Move-Item -Path a.txt -Destination dist\\", "Move-Item $env:TEMP\\a.zip .", "Rename-Item a.txt b.txt",
  "Rename-Item -Path dist\\a.js -NewName b.js", "New-Item -ItemType File -Path a.txt -Force", "New-Item -Type Directory dist | Out-Null", "mkdir dist -Force", "Test-Path C:\\Users\\u\\x", "Clear-Content a.log", "Clear-Host",
  "cls", "Clear-Variable x", "Set-Location src; Remove-Item *.map; Set-Location ..", "cd src; rm *.map; cd ..", "Push-Location src; Remove-Item *.map; Pop-Location", "cd $env:TEMP; Remove-Item x -Recurse",
  "cd C:\\Users\\u\\projekte\\app; Remove-Item dist -Recurse", "Set-Location -Path C:\\Users\\u\\projekte\\app\\src; Remove-Item ..\\dist -Recurse", "if (Test-Path dist) { Remove-Item dist -Recurse -Force }",
  "if (Test-Path .\\dist) { rm -r -fo .\\dist }; npm run build", "try { Remove-Item dist -Recurse -ErrorAction Stop } catch { }", "foreach ($d in 'dist','build') { Remove-Item $d -Recurse -ErrorAction SilentlyContinue }",
  "'dist','build' | ForEach-Object { Remove-Item $_ -Recurse }", "$env:NODE_ENV='test'; npm test", "$x = Get-Content a.txt; $x.Length -gt 1", "if ($a -gt 1) { 'x' }", "1..3 | % { $_ }", "Get-Process node | Stop-Process -Force",
  "Stop-Process -Name node -Force", "Get-Help Remove-Item", "Get-Command rm", "Get-Alias del", "Remove-Variable x", "Remove-Module x", "Remove-Job 1", "Remove-Item variable:x", "Unblock-File a.ps1",
  "Expand-Archive a.zip -DestinationPath out -Force", "Compress-Archive -Path dist -DestinationPath $env:TEMP\\a.zip", "Invoke-WebRequest http://127.0.0.1:3000 -OutFile a.html", "Start-Process npm -ArgumentList 'start'",
  "Select-String -Path src\\*.ts -Pattern 'Remove-Item C:\\\\'", "Format-Table", "Format-List", "Get-Volume", "Get-Disk", "Get-Partition", "rm -rf dist", "rm -rf ./dist node_modules/.cache", "rm -f *.log", "rm -rf \"$TEMP/x\"",
  "rm -rf $TMPDIR/x", "mv a.txt b.txt", "cp -r public/* dist/", "echo x > aus.txt", "npm test 2>/dev/null", "npm test >/dev/null 2>&1", "find . -name '*.pyc' -delete", "find . -name node_modules -prune -o -name '*.ts' -print",
  "cat a.txt | grep x > b.txt", "sed -i 's/a/b/' a.txt", "sed -i 's|/usr|/opt|' a.txt", "touch a.txt", "ls -la", "mkdir -p dist/a", "rm -rf /c/Users/u/projekte/app/dist", "cd /c/Users/u/projekte/app && rm -rf dist",
  "rm -rf /c/Users/u/AppData/Local/Temp/x", "echo x > /c/Users/u/projekte/app/a.txt"
]
describe('w88 Gegenprobe: zweite lange Liste, 0 Fragen bei normaler Arbeit', () => {
  for (const [name, s, liste] of [['sh', linux, SH_ALLTAG], ['cmd und PowerShell', win, WIN_ALLTAG]] as const) {
    it(`${name}: ${liste.length} Befehle`, async () => {
      expect(liste.length).toBeGreaterThanOrEqual(150)
      expect(liste.filter((c) => ziele(s, c).length > 0).map((c) => `${c} -> ${ziele(s, c).join(', ')}`)).toEqual([])
      const gestellt: AskQuestion[] = []
      const f = ordnerFragen({ folders: s, signal: new AbortController().signal, add: () => undefined, ask: async (q) => { gestellt.push(q[0]!); return null } })
      for (const c of liste) expect(await f.klaeren('run_command', { command: c }, 'exec'), c).toBeNull()
      expect(gestellt).toEqual([])
    })
  }
  it('Windows ohne eigene Temp-Angabe: /tmp aus bash-Befehlen bleibt frei', () => {
    const offen: OrdnerSatz = { cwd: 'C:\\Users\\u\\projekte\\app', platform: 'win32', fs, home: 'C:\\Users\\u', list: () => mitNamen([{ path: 'C:\\Users\\u\\projekte\\app', access: 'aendern' }], () => false, 'win32') }
    for (const c of ['rm -rf /tmp/forge-x', 'echo x > /tmp/a.txt']) expect(ziele(offen, c), c).toEqual([])
    expect(ziele(offen, 'rm -rf /c/Users/u/alt')).toHaveLength(1)
  })
  it('Windows-Eigenheiten: Gross/Klein, Laufwerk, Anfuehrungszeichen, Schraegstriche', () => {
    for (const c of ['del C:\\USERS\\U\\PROJEKTE\\APP\\DIST\\X.JS', 'del c:\\users\\u\\projekte\\app\\..\\APP\\dist\\x', 'echo x > c:/users/u/projekte/app/a.txt', 'rd /s /q c:\\users\\u\\appdata\\local\\TEMP\\x', 'del "C:\\Users\\u\\projekte\\app\\dist\\a b.txt"', 'rm -rf /c/Users/u/projekte/app/dist', 'RD /S /Q DIST'])
      expect(ziele(win, c), c).toEqual([])
    for (const c of ['DEL C:\\USERS\\U\\X.TXT', 'del C:\\Users\\u\\projekte\\APP2\\x', 'del C:\\Users\\u\\projekte\\app.alt\\x', 'rd /s /q C:\\Users\\u\\Projekte', 'del C:/Users/u/x.txt', 'del "C:\\Users\\u\\x y.txt"', 'del C:\\Users\\u\\"a b"\\x.txt', 'rd /s /q E:', 'del d:', 'del //rechner/frei/x', 'rd /s /q \\\\?\\C:\\Users\\u\\alt', 'rm -rf /mnt/c/Users/u/alt', 'rd /s /q C:\\Users\\u\\AppData\\Local\\Temp\\..\\x'])
      expect(ziele(win, c), c).toHaveLength(1)
  })
})

describe('w88 Gegenprobe: Last', () => {
  it('viele geschweifte Klammern halten Forge nicht auf und loesen keine Flut von Fragen aus', async () => {
    const t = performance.now()
    expect(ziele(linux, 'rm -rf ' + '{a,b}'.repeat(40))).toEqual([])
    const aussen = ziele(linux, 'rm -rf ../' + '{a,b}'.repeat(40))
    expect(performance.now() - t).toBeLessThan(3000)
    expect(aussen.length).toBeGreaterThan(0)
    expect(aussen.length).toBeLessThanOrEqual(70)
    // wenige Klammern werden weiter einzeln aufgeloest
    expect(ziele(linux, 'rm -rf ~/{a,b}')).toEqual(['/home/u/a', '/home/u/b'])
    expect(ziele(linux, 'rm -rf {dist,../andere}')).toEqual(['/home/u/projekte/andere'])
    // ueber den Weg des Auftrags: ein Nein, und es kommt keine Frage nach der anderen
    const gestellt: AskQuestion[] = []
    const f = ordnerFragen({ folders: linux, signal: new AbortController().signal, add: () => undefined, ask: async (q) => { gestellt.push(q[0]!); return null } })
    expect(await f.klaeren('run_command', { command: 'rm -rf ../' + '{a,b}'.repeat(40) }, 'exec')).not.toBeNull()
    expect(gestellt.length).toBe(1)
  })
  it('ein Befehl mit vielen Zielen ausserhalb: eine Frage, nicht eine je Ziel - bei Nein, ohne Antwort und bei Ja', async () => {
    const viele = 'rm -rf ' + Array.from({ length: 50 }, (_, i) => `/srv/alt${i}`).join(' ')
    for (const [antwort, laeuft] of [[null, false], [1, false], [0, true]] as const) {
      const gestellt: AskQuestion[] = []
      const f = ordnerFragen({ folders: linux, signal: new AbortController().signal, add: () => undefined, ask: async (q) => { gestellt.push(q[0]!); return antwort === null ? null : [{ selected: [antwort] }] } })
      const satz1 = await f.klaeren('run_command', { command: viele }, 'exec')
      expect(satz1 === null, String(antwort)).toBe(laeuft)
      expect(gestellt.length, String(antwort)).toBe(1)
      // derselbe Befehl noch einmal: nach Ja oder Nein keine neue Frage
      if (antwort !== null) { await f.klaeren('run_command', { command: viele }, 'exec'); expect(gestellt.length).toBe(1) }
      // ein anderer Befehl an anderer Stelle fragt wieder
      await f.klaeren('run_command', { command: 'rm -rf /opt/anders' }, 'exec')
      expect(gestellt.length).toBe(2)
    }
  })
  it('sehr lange Befehle: Entscheidung in vertretbarer Zeit', () => {
    const t = performance.now()
    for (const s of [linux, win]) {
      expect(ziele(s, 'rm -rf ' + 'dist/a '.repeat(5000))).toEqual([])
      expect(ziele(s, 'npm test && '.repeat(3000) + 'npm test')).toEqual([])
      expect(ziele(s, 'echo "' + 'a'.repeat(100000))).toEqual([])
      expect(ziele(s, '('.repeat(2000) + 'rm x' + ')'.repeat(2000))).toEqual([])
    }
    expect(performance.now() - t).toBeLessThan(5000)
  })
})

describe('w88 Gegenprobe (Schritt 11): Lesen ausserhalb fragt weiter', () => {
  it('findstr /d: mit Laufwerk und Schraegstrich', () => {
    expect(fragtNieBefehl('findstr /s /d:C:/x muster *.txt', true)).toBe(false)
    expect(fragtNieBefehl('findstr /s /d:C:\\x muster *.txt', true)).toBe(false)
    expect(fragtNieBefehl('findstr /s /i muster *.txt', true)).toBe(true)
    expect(fragtNieBefehl('findstr /s /c:"ein text" *.txt', true)).toBe(true)
  })
})
