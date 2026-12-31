import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { netto, rabattstufe } from './preis.mjs'

test('netto(119) ist 100', () => assert.equal(netto(119), 100))
test('netto(238) ist 200', () => assert.equal(netto(238), 200))
test('rabattstufe(500) ist 2', () => assert.equal(rabattstufe(500), 2))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
