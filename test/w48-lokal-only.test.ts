import { describe, it, expect } from 'vitest'
import { isLocalUrl } from '../src/core/local-url'

describe('Welle 48: Browser-Check und MCP nur lokal (Regel 5)', () => {
  it('erlaubt lokale Adressen und Dateien', () => {
    for (const u of ['http://localhost:5173/', 'http://127.0.0.1:8080/x', 'http://192.168.178.20/', 'http://10.0.0.5', 'http://172.20.1.1', 'http://[::1]:3000/', 'file:///C:/p/index.html', 'data:text/html,hi', 'ws://localhost:24678'])
      expect(isLocalUrl(u), u).toBe(true)
  })
  it('sperrt Internet-Adressen', () => {
    for (const u of ['https://example.com/', 'https://cdn.jsdelivr.net/npm/x', 'http://8.8.8.8/', 'http://172.32.0.1/', 'wss://api.example.org', 'ftp://localhost/', 'kaputt'])
      expect(isLocalUrl(u), u).toBe(false)
  })
})
