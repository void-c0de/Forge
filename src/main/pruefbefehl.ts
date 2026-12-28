// Welle 74: der still gemerkte Pruefbefehl je Projekt (Regeln: core/verify/gemerkt.ts), abgelegt im Datenordner.
import { join } from 'node:path'
import { GEMERKT_FILE, GemerktePruefbefehle } from '../core/verify/gemerkt'
import { dataDir } from './settings'

export const pruefbefehle = new GemerktePruefbefehle(() => join(dataDir(), GEMERKT_FILE))
