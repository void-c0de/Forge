// Welle 66: Erweiterte Sprachserver (LSP_SERVERS) fuer Rust, Go, C#, Luau/Lua, GLSL-Shader, CSS, HTML, JSON & Bash.
import { describe, it, expect } from 'vitest'
import { LSP_SERVERS, serverForFile } from '@core/lsp/manager'

describe('Welle 66: Erweiterte LSP-Sprachserver', () => {
  it('ordnen alle neuen Dateiendungen dem richtigen Sprachserver zu', () => {
    expect(serverForFile('src/main.rs')?.id).toBe('rust')
    expect(serverForFile('cmd/app.go')?.id).toBe('go')
    expect(serverForFile('Player.cs')?.id).toBe('csharp')
    expect(serverForFile('game.luau')?.id).toBe('luau')
    expect(serverForFile('init.lua')?.id).toBe('lua')
    expect(serverForFile('shaders/phong.frag')?.id).toBe('glsl')
    expect(serverForFile('shaders/phong.vert')?.id).toBe('glsl')
    expect(serverForFile('styles/app.css')?.id).toBe('css')
    expect(serverForFile('index.html')?.id).toBe('html')
    expect(serverForFile('forge.json')?.id).toBe('json')
    expect(serverForFile('scripts/start.sh')?.id).toBe('bash')
  })

  it('behalten die bisherigen Kern-LSPs (clangd, typescript, pyright) an erster Stelle', () => {
    expect(LSP_SERVERS.slice(0, 3).map((s) => s.id)).toEqual(['clangd', 'typescript', 'pyright'])
    expect(serverForFile('src/core/agent.ts')?.id).toBe('typescript')
    expect(serverForFile('src/main.cpp')?.id).toBe('clangd')
    expect(serverForFile('app.py')?.id).toBe('pyright')
  })
})
