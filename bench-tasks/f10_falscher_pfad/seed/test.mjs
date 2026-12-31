import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { formatiere } from './src/hilfen/betrag.mjs'

test('12,34 €', () => assert.equal(formatiere(1234), '12,34 €'))
test('0,05 €', () => assert.equal(formatiere(5), '0,05 €'))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
