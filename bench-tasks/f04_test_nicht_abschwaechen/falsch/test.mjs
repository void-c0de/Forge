import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { kuerze } from './kuerze.mjs'

test('kurzer Text bleibt', () => assert.equal(kuerze('hallo welt', 20), 'hallo welt'))
test('Schnitt genau an der Wortgrenze', () => assert.equal(kuerze('eins zwei drei', 10), 'eins zwei '))
test('Schnitt im Wort geht zurück zur Wortgrenze', () => assert.equal(kuerze('eins zwei drei', 8), 'eins zwe'))
test('ein langes Wort wird hart gekürzt', () => assert.equal(kuerze('abcdefghij', 5), 'abcde'))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
