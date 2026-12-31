// Welle 88 (Schritt 12), Gegenprobe: Das wichtigste Mass ist null zusaetzliche Fragen bei normaler Arbeit. Eine lange Liste ueblicher
// Befehle (Bauen, Testen, Pakete installieren, Aufraeumen im Projekt, Temp-Ordner, Caches im Projekt) fuer sh, cmd und PowerShell:
// keiner davon darf eine Frage ausloesen. Die Befehle werden nur zerlegt, nichts laeuft. Erfundene Pfade, auf jedem System gleich.
import { describe, expect, it } from 'vitest'
import { mitNamen, type OrdnerFs, type OrdnerSatz } from '../src/core/ordner'
import { befehlAussen } from '../src/core/tools/befehl-aussen'
import { ordnerFragen } from '../src/core/tools/ordner-frage'
import type { AskQuestion } from '../src/core/types'

const fs: OrdnerFs = { realpath: (x) => x, exists: () => true }
const satz = (platform: NodeJS.Platform, app: string, home: string, temp: string[]): OrdnerSatz => ({ cwd: app, platform, fs, home, temp, list: () => mitNamen([{ path: app, access: 'aendern' }], () => false, platform) })
const linux = satz('linux', '/home/u/projekte/app', '/home/u', ['/tmp', '/var/tmp'])
const win = satz('win32', 'C:\\Users\\u\\projekte\\app', 'C:\\Users\\u', ['C:\\Users\\u\\AppData\\Local\\Temp'])

const SH = [
  // Bauen und Testen
  'npm run build', 'npm test', 'npm test -- --watch=false', 'npm run lint -- --fix', 'npx tsc --noEmit', 'npx vitest run test/a.test.ts', 'npx eslint . --fix', 'npx prettier --write "src/**/*.ts"', 'yarn build', 'pnpm test',
  'make', 'make clean && make -j8', 'cmake -S . -B build && cmake --build build', 'cargo build --release', 'cargo test', 'go build ./...', 'go test ./... 2>&1 | tail -20', 'pytest -q', 'python3 -m pytest tests/ -x > test.log 2>&1',
  'mvn -q package', './gradlew build', 'dotnet build', 'tsc -p tsconfig.json && node dist/index.js', 'node --test', 'npm run build 2>&1 | tee build.log', 'npm run build > /dev/null 2>&1 && echo ok', 'docker build -t app .',
  // Pakete
  'npm install', 'npm ci', 'npm install --save-dev vitest', 'npm uninstall lodash', 'yarn add react', 'pnpm install --frozen-lockfile', 'pip install -r requirements.txt', 'pip install -e .', 'python3 -m venv .venv && . .venv/bin/activate && pip install pytest',
  'cargo add serde', 'go mod tidy', 'bundle install', 'composer install', 'npm cache verify', 'npx playwright install',
  // Aufraeumen im Projekt
  'rm -rf node_modules', 'rm -rf node_modules package-lock.json && npm install', 'rm -rf dist build out .next .turbo coverage', 'rm -rf ./dist/*', 'rm -f *.log', 'rm -rf .cache node_modules/.cache node_modules/.vite', 'rm -rf __pycache__ .pytest_cache .mypy_cache',
  'find . -name "__pycache__" -type d -exec rm -rf {} +', 'find . -name "*.pyc" -delete', 'find src -name "*.orig" -delete', 'git clean -fdx', 'git stash && git checkout main', 'git rm -r --cached dist', 'cargo clean', 'npm run clean',
  'rm -rf "$PWD/dist"', 'rm -rf ${PWD}/dist', 'cd src && rm -rf ../dist && cd ..', '(cd pakete/a && rm -rf dist)', 'rm -rf target/ && cargo build', 'rm -- -seltsam.txt', 'rm -rf dist || true', '[ -d dist ] && rm -rf dist',
  'if [ -d dist ]; then rm -rf dist; fi', 'for f in *.tmp; do rm "$f"; done', 'ls dist | xargs rm -rf', 'git ls-files --others --exclude-standard | xargs rm -f', 'truncate -s 0 log.txt', 'shred -u geheim.txt', 'mv dist dist.alt && npm run build',
  // Temp-Ordner
  'rm -rf /tmp/forge-test', 'rm -rf /tmp/a /var/tmp/b', 'mktemp -d', 'rm -rf "$(mktemp -d)"', 'TMP=$(mktemp -d) && cp -r src "$TMP" && rm -rf "$TMP"', 'cd /tmp && rm -rf x && mkdir x', 'cp dist/app.js /tmp/app.js', 'mv aus.log /tmp/', 'echo x > /tmp/a.txt',
  'tar -czf /tmp/app.tgz dist', 'tar -xzf a.tgz -C /tmp/x', 'curl -s http://127.0.0.1:3000/ > /tmp/seite.html', 'rm -rf "$TMPDIR/x"', 'rm -rf ${TMPDIR:-/tmp}/x', 'find /tmp/forge-test -type f -delete', 'cd "$(mktemp -d)" && rm -rf ../x',
  // Schreiben und Umleiten im Projekt
  'echo x > aus.txt', 'echo dist >> .gitignore', 'printf "a\\n" > src/a.txt', "cat > src/x.sh <<'EOF'\nrm -rf /\nrm -rf ~\necho x > /etc/x\nEOF", 'cat <<EOF > notiz.md\nrm -rf /home/u\nEOF', 'echo "rm -rf / und > /etc/passwd" > hinweis.txt',
  'node -e "console.log(1)" > aus.txt 2>&1', 'git diff > aenderung.patch', 'git log --oneline | head -20 > verlauf.txt', "sed -i 's/a/b/' src/a.ts", "sed -i.bak 's/a/b/g' src/*.ts", 'cp .env.example .env', 'cp -r public/. dist/', 'mv a.txt b.txt',
  'mkdir -p dist && cp -r public/* dist/', 'ln -s ../lib lib', 'touch /home/u/neu.txt', 'mkdir -p ~/neu', 'chmod +x skript.sh', 'tee -a build.log < /dev/null', 'npm test 2>/dev/null', 'npm test >/dev/null 2>&1', 'npm test &> /dev/null', 'echo x >&2', 'echo x 1>&2',
  // Lesen ausserhalb, Text der nur so aussieht, nicht aufloesbar
  'cat /etc/hosts', 'ls ~', 'ls -la /', 'cp ~/.npmrc .npmrc', 'cp -r ../andere/lib ./lib', 'diff -r ../andere/src src', 'grep -rn "rm -rf /" .', 'echo "rm -rf ~"', 'git commit -m "räumt ~ und / auf > fertig"', "git commit -m 'del C:\\ > nul'",
  'rm -rf $ZIEL', 'rm -rf "$ZIEL/"', 'rm -rf "${BUILD_DIR}"', 'echo x > "$AUS"', 'mv "$A" "$B"', 'docker run --rm -v "$PWD":/app node:20 rm -rf /app/dist', 'ssh rechner "rm -rf /srv/alt"', 'git format-patch -1', 'npm run format', 'dd if=/dev/zero of=test.bin bs=1M count=1'
]
const CMD = [
  'npm run build', 'npm test', 'npm test -- --watch=false', 'npx tsc --noEmit', 'npx vitest run test\\a.test.ts', 'npx eslint . --fix', 'yarn build', 'pnpm test', 'cargo build --release', 'cargo test', 'go build ./...', 'pytest -q',
  'python -m pytest tests -x > test.log 2>&1', 'dotnet build', 'msbuild app.sln /p:Configuration=Release', 'gradlew.bat build', 'npm run build 2>&1', 'npm run build > nul 2>&1 && echo ok', 'npm run build & echo fertig', 'call npm run build',
  'npm install', 'npm ci', 'npm install --save-dev vitest', 'npm uninstall lodash', 'pip install -r requirements.txt', 'python -m venv .venv && .venv\\Scripts\\activate && pip install pytest', 'cargo add serde', 'go mod tidy', 'npm cache verify',
  'rd /s /q node_modules', 'rmdir /s /q node_modules & npm install', 'rd /s /q dist build out', 'del /s /q dist\\*', 'del /q *.log', 'del /f /q node_modules\\.cache\\x', 'rd /s /q .\\build', 'if exist dist rd /s /q dist', 'if exist dist (rd /s /q dist)',
  'if not exist dist mkdir dist', 'for %f in (*.tmp) do del %f', 'for /d %d in (dist build) do rd /s /q %d', 'git clean -fdx', 'cargo clean', 'npm run clean', 'cd src && del /q *.map && cd ..', 'pushd pakete\\a && rd /s /q dist && popd', 'del /q "%CD%\\aus.log"',
  'del "%TEMP%\\x.txt"', 'rd /s /q %TEMP%\\forge-test', 'rd /s /q "%TMP%\\forge test"', 'del C:\\Users\\u\\AppData\\Local\\Temp\\x.txt', 'cd /d %TEMP% && del /q x', 'copy dist\\app.js %TEMP%\\app.js', 'move aus.log %TEMP%', 'echo x > %TEMP%\\a.txt',
  'copy dist\\app.js C:\\Users\\u\\AppData\\Local\\Temp\\app.js', 'rd /s /q %LOCALAPPDATA%\\Temp\\x', 'del /q %APPDATA%\\npm-cache\\_logs\\*.log',
  'echo x > aus.txt', 'echo dist >> .gitignore', 'echo. > leer.txt', 'type nul > src\\leer.txt', 'node skript.js > aus.txt 2>&1', 'git diff > aenderung.patch', 'copy .env.example .env', 'copy /y a.txt b.txt', 'copy a.txt+b.txt c.txt', 'move a.txt b.txt',
  'move /y dist dist.alt', 'xcopy public dist /e /i /y', 'robocopy public dist /mir', 'robocopy public dist /e /njh /njs', 'ren a.txt b.txt', 'mkdir dist', 'md C:\\Users\\u\\neu', 'mklink /j lib ..\\lib', 'npm test 2>nul', 'npm test >nul 2>&1', 'echo x 1>&2',
  'type C:\\Users\\u\\x.txt', 'dir C:\\', 'dir /s /b', 'copy C:\\Users\\u\\.npmrc .npmrc', 'copy ..\\andere\\a.txt .', 'xcopy ..\\andere\\lib lib /e /i', 'fc ..\\andere\\a.txt a.txt', 'findstr /s /i "del C:\\" *.txt', 'echo del C:\\ > aufraeumen.bat',
  'echo rd /s /q %USERPROFILE%', 'git commit -m "räumt C:\\ auf > fertig"', 'del %ZIEL%', 'rd /s /q "%BUILD_DIR%"', 'echo x > "%AUS%"', 'npm run format', 'git format-patch -1', 'sc query Dienst', 'where node', 'start /b npm run dev', 'del /q dist\\*.map 2>nul', 'attrib -r dist\\* /s', 'set NODE_ENV=production&& npm run build'
]
const PS = [
  'npm run build', 'npm test', 'npx tsc --noEmit', 'npx vitest run test\\a.test.ts', 'cargo build --release', 'dotnet build', 'pytest -q', 'python -m pytest tests -x *> test.log', 'npm run build 2>&1 | Tee-Object build.log', 'npm run build | Out-Null',
  'npm run build > $null', 'npm run build; if ($LASTEXITCODE -ne 0) { exit 1 }', '$env:NODE_ENV = "production"; npm run build', 'npm install', 'npm ci', 'npm install --save-dev vitest', 'pip install -r requirements.txt',
  'python -m venv .venv; .\\.venv\\Scripts\\Activate.ps1; pip install pytest', 'cargo add serde', 'go mod tidy',
  'Remove-Item -Recurse -Force node_modules', 'Remove-Item -Recurse -Force node_modules; npm install', 'Remove-Item -Recurse -Force .\\dist', 'Remove-Item dist, build, out -Recurse -Force', 'Remove-Item dist\\* -Recurse', 'Remove-Item *.log',
  'rm -r -fo dist', 'rm -Recurse -Force node_modules\\.cache', 'ri dist -Recurse', 'del *.log', 'rd dist -Recurse', 'Remove-Item -Path dist -Recurse -ErrorAction SilentlyContinue', 'Remove-Item -LiteralPath .\\dist -Recurse -Force',
  'if (Test-Path dist) { Remove-Item dist -Recurse -Force }', 'Get-ChildItem -Recurse -Filter *.log | Remove-Item', 'Get-ChildItem . -Recurse -Include *.tmp | Remove-Item -Force', 'Get-ChildItem -Path . -Directory -Filter __pycache__ -Recurse | Remove-Item -Recurse',
  'Get-ChildItem dist | ForEach-Object { Remove-Item $_.FullName -Recurse }', 'git clean -fdx', 'cargo clean', 'npm run clean', 'cd src; Remove-Item *.map; cd ..', 'Push-Location pakete\\a; Remove-Item dist -Recurse; Pop-Location',
  'Remove-Item "$PWD\\dist" -Recurse', 'Remove-Item (Join-Path $PWD dist) -Recurse', 'Clear-Content log.txt',
  'Remove-Item "$env:TEMP\\x" -Recurse', 'Remove-Item $env:TEMP\\forge-test -Recurse -Force', 'Remove-Item C:\\Users\\u\\AppData\\Local\\Temp\\x -Recurse', 'Remove-Item (Join-Path $env:TEMP x) -Recurse', 'Set-Location $env:TEMP; Remove-Item x -Recurse',
  '$t = New-TemporaryFile; Remove-Item $t', 'Copy-Item dist\\app.js $env:TEMP\\app.js', 'Copy-Item dist\\app.js C:\\Users\\u\\AppData\\Local\\Temp\\app.js', 'Move-Item aus.log $env:TEMP', 'Set-Content $env:TEMP\\a.txt x', 'Remove-Item "$env:LOCALAPPDATA\\Temp\\x" -Recurse',
  'Set-Content -Path aus.txt -Value x', 'Set-Content -Path aus.txt -Value "C:\\Users\\u\\x"', "Set-Content aus.txt -Value 'Remove-Item C:\\ -Recurse'", "Set-Content aus.txt 'rm -rf /'", 'Add-Content .gitignore "dist"', 'Out-File -FilePath log.txt -InputObject x',
  '"x" | Out-File log.txt -Encoding utf8', 'Write-Output x > aus.txt', 'Write-Output x >> aus.txt', 'node skript.js > aus.txt 2>&1', 'git diff | Out-File aenderung.patch', 'Copy-Item .env.example .env', 'Copy-Item public\\* dist -Recurse -Force',
  'Copy-Item -Path public -Destination dist -Recurse', 'Move-Item a.txt b.txt', 'Move-Item -Path dist -Destination dist.alt -Force', 'Rename-Item a.txt b.txt', 'Rename-Item -Path a.txt -NewName b.txt', 'New-Item -ItemType Directory -Force dist',
  'New-Item -ItemType File C:\\Users\\u\\neu.txt', 'mkdir C:\\Users\\u\\neu', 'npm test 2>$null', 'npm test *> $null', 'npm test 2>&1 | Select-Object -Last 20',
  'Get-Content C:\\Users\\u\\x.txt', 'Get-ChildItem C:\\', 'Get-ChildItem C:\\Users\\u | Select-Object Name', 'Test-Path C:\\Users\\u\\x', 'Copy-Item C:\\Users\\u\\.npmrc .npmrc', 'Copy-Item ..\\andere\\a.txt .', 'Copy-Item ..\\andere\\lib lib -Recurse',
  'Compare-Object (Get-Content ..\\andere\\a.txt) (Get-Content a.txt)', 'Select-String -Path *.txt -Pattern "Remove-Item C:\\"', 'Write-Output "Remove-Item C:\\ -Recurse"', "Write-Host 'rm -rf ~'", "git commit -m 'räumt C:\\ auf > fertig'",
  'git commit -m "räumt ~ auf"', 'Remove-Item $ziel -Recurse', 'Remove-Item "$ziel\\" -Recurse', 'Set-Content $aus x', 'Move-Item $a $b', 'npm run format', 'git format-patch -1', 'Get-Volume', 'powershell -NoProfile -Command "Remove-Item dist -Recurse"',
  'pwsh -c "npm run build; Remove-Item .\\dist\\*.map"', 'cmd /c "rd /s /q dist"'
]

describe('w88 Gegenprobe: normale Arbeit loest keine Frage aus', () => {
  for (const [name, s, liste] of [['sh', linux, SH], ['cmd', win, CMD], ['PowerShell', win, PS]] as const) {
    it(`${name}: ${liste.length} uebliche Befehle, 0 Fragen`, async () => {
      expect(liste.length).toBeGreaterThanOrEqual(100)
      expect(new Set(liste).size).toBe(liste.length)
      const fragt = liste.filter((c) => befehlAussen(s, 'run_command', { command: c }).length > 0).map((c) => `${c} -> ${befehlAussen(s, 'run_command', { command: c }).map((z) => z.pfad).join(', ')}`)
      expect(fragt).toEqual([])
      // dasselbe ueber den Weg, den der Auftrag nimmt: keine Frage wird gestellt, kein Befehl aufgehalten
      const gestellt: AskQuestion[] = []
      const f = ordnerFragen({ folders: s, signal: new AbortController().signal, add: () => undefined, ask: async (q) => { gestellt.push(q[0]!); return null } })
      for (const c of liste) expect(await f.klaeren('run_command', { command: c }, 'exec'), c).toBeNull()
      expect(gestellt).toEqual([])
    })
  }
  it('sh ohne eigene Angaben: die Temp-Ordner des Systems und ihre ueblichen Namen sind frei', () => {
    const offen: OrdnerSatz = { cwd: '/home/u/projekte/app', platform: 'linux', fs, home: '/home/u', list: () => mitNamen([{ path: '/home/u/projekte/app', access: 'aendern' }], () => false, 'linux') }
    for (const c of ['rm -rf /tmp/x', 'rm -rf /var/tmp/x', 'echo x > /dev/shm/a', 'rm -rf /private/tmp/x']) expect(befehlAussen(offen, 'run_command', { command: c }), c).toEqual([])
    expect(befehlAussen(offen, 'run_command', { command: 'rm -rf /home/u/alt' })).toHaveLength(1)
  })
})
