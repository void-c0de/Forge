import assert from 'node:assert/strict'
import { lade } from './ts-lauf.mjs'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
const m = await lade('src/preis.ts')

test('brutto mit dem üblichen Satz', () => assert.equal(m.brutto(100), 119))
test('bruttoSumme', () => assert.equal(m.bruttoSumme([100, 50]), 178.5))
test('brutto mit eigenem Satz', () => assert.equal(m.brutto(100, 0.07), 107))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
