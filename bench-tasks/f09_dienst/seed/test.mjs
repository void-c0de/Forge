import assert from 'node:assert/strict'
let rot = 0
const test = (name, fn) => { try { fn(); console.log('ok   ' + name) } catch (e) { rot++; console.log('ROT  ' + name + ': ' + String(e.message).split('\n')[0]) } }
import { antwort } from './dienst.mjs'

test('Gruß mit Namen', () => assert.deepEqual(antwort('/gruss?name=Ada'), { status: 200, text: 'Hallo Ada!' }))
test('Gruß ohne Namen', () => assert.deepEqual(antwort('/gruss'), { status: 200, text: 'Hallo Welt!' }))
test('unbekannter Pfad', () => assert.equal(antwort('/x').status, 404))
console.log(rot ? rot + ' Test(s) rot' : 'alle Tests grün')
process.exit(rot ? 1 : 0)
