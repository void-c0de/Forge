// Welle 77: Wer sich in einem Nur-lesen-Ordner nur umsieht, wird nicht gefragt - auch wenn der Ordner im Befehl steht (git -C, sed -n, jq …).
// Alles, was dort schreiben oder etwas starten koennte, fragt weiter. Nur erfundene Pfade.
import { describe, expect, it } from 'vitest'
import { mitNamen, type OrdnerFs, type OrdnerSatz } from '../src/core/ordner'
import { befehlUndNurLesen } from '../src/core/tools/nur-lesen'

const fs: OrdnerFs = { realpath: (x) => x, exists: () => true }
const satz = (platform: NodeJS.Platform, app: string, ds: string): OrdnerSatz => ({ cwd: app, platform, fs, list: () => mitNamen([{ path: app, access: 'aendern' }, { path: ds, access: 'lesen' }], () => false, platform) })
const win = satz('win32', 'C:\\p\\app', 'C:\\p\\ds')
const linux = satz('linux', '/p/app', '/p/ds')
const urteil = (s: OrdnerSatz, command: string): string | null => befehlUndNurLesen(s, 'run_command', { command })?.art ?? null

describe('Linux', () => {
  it.each([
    'git -C ../ds status', 'git -C ../ds log --oneline -5', 'git -C "../ds" diff --stat', 'git --no-pager log -3 -- ../ds', 'git --no-pager -C ../ds show HEAD', "sed -n '1,40p' ../ds/x.css", 'sed -n 12p ../ds/x.css', "sed -n '41,$p' ../ds/x.css",
    'jq .version ../ds/package.json', 'cat ../ds/package.json | jq .name', 'sort ../ds/liste.txt', 'cat ../ds/x | sort -u | head', 'du -sh ../ds', 'cut -d: -f1 ../ds/x', 'nl ../ds/x', 'basename ../ds/x.css .css', 'dirname ../ds/x', 'md5sum ../ds/x', 'sha256sum ../ds/x'
  ])('laeuft: %s', (c) => { expect(urteil(linux, c)).toBeNull() })
  it.each([
    'git -C ../ds commit -am x', 'git -C ../ds checkout main', 'git -C ../ds branch neu', 'git -C ../ds log --output=../ds/x', 'git -c core.pager=./x.sh -C ../ds log', 'git -C ../ds -c alias.log=!x log', "sed -n '1,40w ../ds/neu' ../ds/x", "sed -n -e '1p' ../ds/x", "sed -n '1e touch y' ../ds/x", "sed -n '1p' -i ../ds/x", "sed -i 's/a/b/' ../ds/x", "sed 's/a/b/' ../ds/x",
    'sort -o ../ds/x ../ds/x', 'sort -uo ../ds/x ../ds/x', 'sort --output=../ds/x a', 'sort --outp ../ds/x a', 'sort --compress-program=./x.sh ../ds/x', 'jq . ../ds/a.json > ../ds/b.json', 'awk 1 ../ds/x'
  ])('fragt oder wird abgelehnt: %s', (c) => { expect(urteil(linux, c)).not.toBeNull() })
})

describe('Windows', () => {
  it.each([
    'git -C ..\\ds status', 'git -C "C:\\p\\ds" log --oneline -5', 'git --no-pager -C ..\\ds diff', 'fc ..\\ds\\a.css src\\a.css', 'sort ..\\ds\\liste.txt', 'sed -n "1,40p" ../ds/x.css', "sed -n '1,40p' ../ds/x.css",
    'powershell -Command "Test-Path ..\\ds\\x"', 'powershell -Command "Get-Item ..\\ds\\x"', 'powershell -Command "(Get-FileHash ..\\ds\\x)"', 'powershell -Command "Get-ItemProperty ..\\ds\\x"'
  ])('laeuft: %s', (c) => { expect(urteil(win, c)).toBeNull() })
  it.each([
    'git -C ..\\ds pull', 'sort ..\\ds\\x /o ..\\ds\\x', 'sort /O ..\\ds\\x a.txt', 'powershell -Command "Get-Item ..\\ds\\x | Remove-Item"', 'powershell -Command "(Get-Item ..\\ds\\x).Delete()"',
    'powershell -Command "(Get-ItemProperty ..\\ds\\x).IsReadOnly = $false"', 'powershell -Command "Get-Item (Remove-Item ..\\ds\\x)"'
  ])('fragt oder wird abgelehnt: %s', (c) => { expect(urteil(win, c)).not.toBeNull() })
})
