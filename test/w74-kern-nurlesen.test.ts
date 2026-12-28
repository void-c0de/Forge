// Welle 74: „Nur lesen“ und Befehle. Der Hilfetext am Recht verspricht: Nennt ein Befehl den Ordner, fragt Forge vorher. Hier steht, welche
// Befehle abgelehnt werden (schreibt), welche fragen (unklar) und welche einfach laufen (null). Nur erfundene Pfade.
import { describe, expect, it } from 'vitest'
import { mitNamen, type OrdnerFs, type OrdnerSatz } from '../src/core/ordner'
import { isReadOnlyCommand } from '../src/core/permissions'
import { befehlUndNurLesen } from '../src/core/tools/nur-lesen'

const fs: OrdnerFs = { realpath: (x) => x, exists: () => true }
const satz = (platform: NodeJS.Platform, app: string, ds: string): OrdnerSatz => ({ cwd: app, platform, fs, list: () => mitNamen([{ path: app, access: 'aendern' }, { path: ds, access: 'lesen' }], () => false, platform) })
const win = satz('win32', 'C:\\p\\app', 'C:\\p\\ds')
const linux = satz('linux', '/p/app', '/p/ds')
const darin = satz('linux', '/p/app', '/p/app/fremd')
const urteil = (s: OrdnerSatz, command: string, cwd?: string): string | null => befehlUndNurLesen(s, 'run_command', { command, ...(cwd ? { cwd } : {}) })?.art ?? null

describe('Windows (cmd.exe, PowerShell, Git Bash)', () => {
  it.each([
    'powershell -Command "Remove-Item ..\\ds\\x"', 'powershell -NoProfile -Command "Set-Content -Path C:\\p\\ds\\a.txt -Value x"', 'powershell "Remove-Item -Recurse -Force ..\\ds"',
    'powershell -ExecutionPolicy Bypass -c "cd ..\\ds; New-Item neu.txt"', 'pwsh -Command "& { Remove-Item -LiteralPath:..\\ds\\x }"', 'cmd /c "del ..\\ds\\x"', 'cmd /d /s /c del ..\\ds\\x', 'cmd /c "cd ..\\ds && del x"',
    'xcopy a ..\\ds /E /Y', 'copy a.txt C:\\P\\DS\\', 'robocopy dist ..\\ds /MIR', 'move ..\\ds\\a.txt .', 'echo x>..\\ds\\x', 'echo x >>"..\\ds\\x"', 'type nul > ..\\ds\\x', 'dir 2>..\\ds\\x', 'rd /s /q ..\\ds\\alt', 'cd..\\ds && del x', 'mklink /D ..\\ds\\x src',
    'powershell -Command "Copy-Item -Destination ..\\ds -Path a"', 'powershell -Command "Copy-Item a ..\\ds -Filter *.css"', 'bash -c "rm -rf ../ds/src"', 'bash -c "rm /c/p/ds/x"', 'call del ..\\ds\\x'
  ])('abgelehnt: %s', (c) => { expect(urteil(win, c)).toBe('schreibt') })
  it.each([
    'cd /d C:\\p\\ds & npm audit fix', 'python -c "open(r\'..\\ds\\x\',\'w\')"', "node -e \"require('fs').rmSync('../ds/x')\"", 'powershell -Command "Get-ChildItem ..\\ds | Remove-Item"', 'dir /b ..\\ds | powershell -Command "$input | Remove-Item"',
    'powershell -Command "[IO.File]::WriteAllText(\'..\\ds\\x\',\'y\')"', 'powershell -Command "(Get-ChildItem ..\\ds\\x).Delete()"', 'for %i in (..\\ds\\*) do del %i', 'del a.txt,..\\ds\\x', 'link /OUT:..\\ds\\x.exe a.obj', "bash -c 'touch ../ds/x'", 'del /s /q ..\\*.log', "echo it's > ..\\ds\\x & rem it's"
  ])('nicht ohne Frage: %s', (c) => { expect(urteil(win, c)).not.toBeNull() })
  it.each([
    'dir ..\\ds', 'type ..\\ds\\farben.css', 'copy ..\\ds\\farben.css src\\', 'copy ..\\ds\\farben.css', 'xcopy ..\\ds src\\ds /E /Y', 'npm test', 'npm run build & echo fertig', 'cd ..\\ds && dir > nul', 'findstr /s blau ..\\ds\\*.css', 'cmd /c "type ..\\ds\\a.css"',
    'powershell -Command "Get-Content ..\\ds\\a.css | Select-String blau"', 'powershell -NoProfile -Command "Get-ChildItem -Recurse src"', 'npm test 2>&1', 'dir ..\\ds 2>nul', 'docker run -v C:\\p\\app:/data bild'
  ])('laeuft: %s', (c) => { expect(urteil(win, c)).toBeNull() })
})

describe('Linux', () => {
  it.each([
    'bash -c "touch ../ds/x"', "sh -c 'rm -rf ../ds/src'", 'bash -lc "cd ../ds && rm x"', 'sudo rm ../ds/x', 'timeout 10 rm -f ../ds/x', 'A=1 touch ../ds/x', '(cd ../ds && rm x)', 'if true; then rm ../ds/x; fi', 'echo "$(rm ../ds/x)"', 'echo `rm ../ds/x`', 'eval "rm ../ds/x"',
    'cp -t ../ds a b', 'cp --target-directory=../ds a', 'cp -T a ../ds/x', 'echo hi>../ds/a', 'npm test &> ../ds/log', 'cat <<EOF > ../ds/a\nhallo\nEOF', 'cat x | tee ../ds/y', 'pushd ../ds && touch x', 'rm "../ds/a b"', 'cd .. && rm -r ds', 'rm ../ds/*.css', 'touch $PWD/../ds/x'
  ])('abgelehnt: %s', (c) => { expect(urteil(linux, c)).toBe('schreibt') })
  it.each([
    'cd ../ds && npm audit fix', 'cd ../ds && git branch -D main', 'git diff --output=../ds/x.txt', 'tar xf a.tar -C../ds', 'rm -r ..', 'rm -rf ../d?', 'rm -rf ../*/build', 'rm -rf ../{ds,x}', 'cd .. && rm -rf *', 'chmod -R 755 ..', 'D=../ds; touch $D/x', 'for f in ../ds/*; do rm "$f"; done',
    'find ../ds -name "*.css" | xargs rm', 'cat ../ds/bauen.sh | bash', "python3 - <<'EOF'\nopen('../ds/x', 'w')\nEOF", 'docker run -v /p/ds:/data bild', 'ln -s ../ds verweis', 'rg --pre ./x.sh blau ../ds', 'rsync -a --delete dist/ ..', 'npm --prefix ../ds install', 'python3 -c "open(\'../ds/a b\',\'w\')"', 'node x.js $(realpath ../ds)'
  ])('fragt: %s', (c) => { expect(urteil(linux, c)).toBe('unklar') })
  it.each([
    'cat ../ds/a.css', 'cp ../ds/a.css src/', 'cp -r ../ds/schriften .', 'ls ../ds | head -5', "find ../ds -name '*.css' | xargs grep -l blau", 'cd ../ds && git status && git branch -a', 'cd ../ds && ls 2>/dev/null', '(cd ../ds && ls); touch x', 'cd ../ds && ls && cd - && touch x', 'pushd ../ds; ls; popd; touch x',
    'mv a.txt ..', 'rm -rf dist', 'rm *.log', 'npm test && npm run build', 'echo "siehe ../ds/a.css"', "cat > README.md <<'EOF'\nsiehe ../ds/a.css, dort rm -delete\nEOF", 'echo $(cat ../ds/version)', 'grep -rn "a|b" ../ds', 'bash -c "ls ../ds"', 'for f in src/*; do echo "$f"; done', 'curl https://beispiel.example/ds/x', 'node -e "console.log(1)"', 'git commit -m "ds angepasst; fertig"'
  ])('laeuft: %s', (c) => { expect(urteil(linux, c)).toBeNull() })
  it('Ordner im Projekt selbst: nur was ihn trifft', () => {
    for (const c of ['rm -rf .', 'rm -rf ./*', 'rm -r /p', 'rm -rf f*']) expect(urteil(darin, c), c).toBe('unklar')
    for (const c of ['rm -rf dist', 'rm *.log', 'npm install', 'mv dist/a .']) expect(urteil(darin, c), c).toBeNull()
  })
  it('startet der Befehl schon dort, zaehlt das mit', () => {
    expect(urteil(linux, 'touch x', '../ds')).toBe('schreibt')
    expect(urteil(linux, 'npm install', '../ds')).toBe('unklar')
    expect(urteil(linux, 'ls', '../ds')).toBeNull()
  })
  it('auch sehr lange Befehle kosten nichts Spuerbares', () => {
    const lang = `python3 - <<'EOF'\n${Array.from({ length: 5000 }, (_, i) => `print("zeile ${i}", a${i}/b${i})`).join('\n')}\nopen('../ds/x','w')\nEOF`
    const t = performance.now()
    urteil(linux, lang)
    expect(performance.now() - t).toBeLessThan(500)
  })
})

it('nur lesend sind Befehle auch mit Schaltern nur, wenn sie nichts aendern', () => {
  for (const c of ['npm audit fix', 'npm audit --force fix', 'git branch -D main', 'git branch neu', 'git branch -m alt neu', 'git diff --output=x', 'git log --output x', 'rg --pre ./x.sh a', 'tree -o x']) expect(isReadOnlyCommand(c), c).toBe(false)
  for (const c of ['npm audit', 'npm audit --json', 'git branch', 'git branch -a', 'git branch -vv', 'git branch --show-current', 'git branch --contains HEAD', "git branch --list 'u-*'", 'git diff --stat', 'git log --oneline -5', 'rg blau src', 'tree -L 2']) expect(isReadOnlyCommand(c), c).toBe(true)
})
