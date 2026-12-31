import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { standard, ermaessigt, voll } from './tarife.mjs'

test('standard', () => assert.equal(standard(100), 119))
test('ermäßigt', () => assert.equal(ermaessigt(100), 107))
test('voll', () => assert.equal(voll(100), 119))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
