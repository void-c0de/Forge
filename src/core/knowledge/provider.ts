// Welle 6 (CORE-A): Registrierung steckbarer Wissens-Provider. 'local' (BM25-Stichwortindex ohne Modell) ist
// vorregistriert; spaeter kann z. B. ein Embedding-Provider dazukommen. Ein Provider startet NIE einen Modellserver.
import type { KnowledgeProvider } from '../types'
import { LocalKnowledgeProvider } from './local'

type Factory = (indexDir: string) => KnowledgeProvider

const factories = new Map<string, Factory>()
const instances = new Map<string, KnowledgeProvider>()

/** Fabrik unter einem Namen registrieren (ueberschreibt still). */
export function registerKnowledgeProvider(name: string, factory: Factory): void {
  factories.set(name, factory)
  for (const key of Array.from(instances.keys())) if (key.startsWith(name + '\u0000')) instances.delete(key)
}

/**
 * Provider holen (eine Instanz je Name + Index-Ordner). Unbekannter Name -> Rueckfall auf 'local', damit eine falsche
 * Einstellung nie die Suche lahmlegt.
 */
export function getKnowledgeProvider(name: string, indexDir: string): KnowledgeProvider {
  const key = (factories.has(name) ? name : 'local') + '\u0000' + indexDir
  let inst = instances.get(key)
  if (!inst) {
    const factory = factories.get(name) ?? factories.get('local')!
    inst = factory(indexDir)
    instances.set(key, inst)
  }
  return inst
}

export function listKnowledgeProviders(): string[] {
  return Array.from(factories.keys())
}

registerKnowledgeProvider('local', (indexDir) => new LocalKnowledgeProvider(indexDir))
