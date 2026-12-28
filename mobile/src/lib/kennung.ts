// Zufaellige Kennungen: Installation (pairing.ts) und gesendete Nachrichten (sendeId, state/store.ts).
/** Zufaellige Kennung (ohne Bezug zu Geraetedaten). */
export function newDeviceId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c?.randomUUID) return c.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}
