// Inline-Erweiterung fuer marked (PC-Renderer und Android-App): ":joy:" -> 😂. Nur im Fliesstext - Code-Bloecke, Inline-Code,
// Links-Ziele und HTML erkennt marked vorher selbst, dort kommt die Erweiterung nicht an. Unbekannte Kurzcodes bleiben Text.
// Ohne Typ-Import aus marked, damit core nicht von marked abhaengt (die Form passt auf marked.use({ extensions })).

import { firstShortcodeIndex, shortcodeAtStart } from './emoji'

export interface EmojiToken { type: 'emoji'; raw: string; text: string }

export const emojiMarkedExtension = {
  name: 'emoji',
  level: 'inline' as const,
  start(src: string): number | undefined {
    const i = firstShortcodeIndex(src)
    return i < 0 ? undefined : i
  },
  tokenizer(src: string): EmojiToken | undefined {
    const hit = shortcodeAtStart(src)
    return hit ? { type: 'emoji', raw: hit.raw, text: hit.emoji } : undefined
  },
  renderer(token: { text?: unknown }): string {
    return String(token.text ?? '') // nur Emoji-Zeichen aus der eigenen Tabelle - kein HTML noetig
  }
}
