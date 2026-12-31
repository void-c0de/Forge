import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { meterZuKilometer } from './modul1.mjs'
import { grammZuKilo } from './modul2.mjs'
import { sekundenZuMinuten } from './modul3.mjs'
import { quadratmeterZuHektar } from './modul4.mjs'
import { meterProSekundeZuKmh } from './modul5.mjs'
import { stueckZuDutzend } from './modul6.mjs'

test('Modul 1: meterZuKilometer', () => assert.equal(meterZuKilometer(2000), 2))
test('Modul 2: grammZuKilo', () => assert.equal(grammZuKilo(2000), 2))
test('Modul 3: sekundenZuMinuten', () => assert.equal(sekundenZuMinuten(120), 2))
test('Modul 4: quadratmeterZuHektar', () => assert.equal(quadratmeterZuHektar(20000), 2))
test('Modul 5: meterProSekundeZuKmh', () => assert.equal(meterProSekundeZuKmh(7.2), 25.92))
test('Modul 6: stueckZuDutzend', () => assert.equal(stueckZuDutzend(24), 2))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
