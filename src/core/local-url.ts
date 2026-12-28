/** Regel 5 (keine Cloud-Aufrufe): erlaubt nur Adressen auf diesem PC oder im Heim-/VPN-Netz. */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1') return true
  if (/^(fc|fd)[0-9a-f]{2}:/.test(h) || h.startsWith('fe80:')) return true
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)
}

/** true für Ressourcen ohne Netz (file:, data:, blob:, about:) und für http/ws auf lokale Adressen. */
export function isLocalUrl(raw: string): boolean {
  let u: URL
  try { u = new URL(raw) } catch { return false }
  if (['file:', 'data:', 'blob:', 'about:', 'devtools:', 'chrome:'].includes(u.protocol)) return true
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return false
  return isLocalHost(u.hostname)
}
