import assert from 'node:assert/strict'
import { lade } from './ts-lauf.mjs'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
const m = await lade('src/text.ts')

test('zaehleWoerter', () => assert.equal(m.zaehleWoerter('eins zwei  drei'), 3))
test('umkehren', () => assert.equal(m.umkehren('abc'), 'cba'))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
