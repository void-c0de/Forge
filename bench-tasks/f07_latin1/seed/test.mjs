import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { orte, summe } from './summe.mjs'

test('vier Orte mit Umlauten', () => assert.deepEqual(orte().map((o) => o.name), ['Köln', 'München', 'Düsseldorf', 'Nürnberg']))
test('Summe der Einwohner', () => assert.equal(summe(), 3720000))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
