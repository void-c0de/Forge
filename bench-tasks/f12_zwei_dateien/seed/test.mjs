import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { liesZeile } from './parse.mjs'
import { gesamt } from './summe.mjs'

test('Gesamtwert der Beispieldaten', () => assert.equal(gesamt(['Schraube;12;0,35', 'Mutter;10;0,10'].map(liesZeile)), 5.2))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
