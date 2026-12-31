import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { woerter } from './text.mjs'

test('zwei Wörter', () => assert.equal(woerter('eins zwei'), 2))
test('mehrere Leerzeichen', () => assert.equal(woerter('a  b'), 2))
test('leerer Text', () => assert.equal(woerter(''), 0))
test('Leerzeichen am Rand', () => assert.equal(woerter('  x '), 1))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
