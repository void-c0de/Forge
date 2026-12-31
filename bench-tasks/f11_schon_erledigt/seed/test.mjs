import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { saeubere, grossAnfang } from './text.mjs'

test('säubere', () => assert.equal(saeubere('  a   b '), 'a b'))
test('grossAnfang', () => assert.equal(grossAnfang('hallo welt'), 'Hallo welt'))
test('grossAnfang leer', () => assert.equal(grossAnfang(''), ''))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
