import test from 'node:test'
import assert from 'node:assert/strict'
import { wochentag } from '../datum.mjs'

test('5. Januar 2026 ist ein Montag', () => assert.equal(wochentag('2026-01-05'), 'Montag'))
test('11. Januar 2026 ist ein Sonntag', () => assert.equal(wochentag('2026-01-11'), 'Sonntag'))
