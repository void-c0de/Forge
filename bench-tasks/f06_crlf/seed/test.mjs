import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { sortiere, groesste } from './liste.mjs'

test('sortiert nach Größe', () => assert.deepEqual(sortiere([10, 9, 1]), [1, 9, 10]))
test('größte Zahl', () => assert.equal(groesste([9, 100, 20]), 100))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
