// Text als Datei anbieten: Forge fragt nach dem Ort (Speichern-Dialog von Electron bzw. Download im Browser).
export function sichern(name: string, text: string, art: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: art }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
