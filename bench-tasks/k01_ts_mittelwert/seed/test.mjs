import assert from 'node:assert/strict'
import { lade } from './ts-lauf.mjs'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
const { summe, mittelwert } = await lade('src/statistik.ts')

test('summe', () => assert.equal(summe([2, 4, 6]), 12))
test('mittelwert', () => assert.equal(mittelwert([2, 4, 6]), 4))
test('mittelwert einer leeren Liste', () => assert.equal(mittelwert([]), 0))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
