import { defineConfig } from 'vitest/config'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

// gsap (Titel-Effekt) steht seit Welle 74 auch am PC in package.json. Wer node_modules noch nicht neu eingerichtet hat, nimmt solange die Kopie der App.
const gsap: Record<string, string> = existsSync(resolve('node_modules/gsap')) ? {} : { gsap: resolve('mobile/node_modules/gsap') }

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx', 'src/**/*.test.ts'],
    environment: 'node',
    // Windows unter Last: 5000 ms reichen fuer git-/spawn-lastige Tests nicht (Suite war auf diesem PC rot).
    testTimeout: 20000,
    hookTimeout: 40000, // Tests, die vor jedem Fall die ganze Oberflaeche frisch laden, brauchen unter Last mehr als 10 s
    // Welle 13b: Neuversuche nach Verbindungsfehlern im Test ohne Sekunden-Wartezeit (Mock-Server, kein echtes Modell)
    env: { FORGE_LLM_RETRY_MS: '5' }
  },
  // Bausteine der Handy-App laufen in den Tests mit demselben React wie der PC
  resolve: { dedupe: ['react', 'react-dom'], alias: { '@core': resolve('src/core'), ...gsap } }
})