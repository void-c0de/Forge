// Welle 54: Bild-Upload aus der Android-App (Datei lesen, grosse Handy-Fotos lokal auf max. 1600 px verkleinern).

export const MAX_MOBILE_IMAGES = 8
export const MAX_MOBILE_IMAGE_DIM = 1600

export interface PreparedImage {
  name: string
  base64: string
  previewUrl: string
}

/** Entfernt einen fuehrenden "data:<mime>;base64,"-Kopf. */
export function stripDataUrlPrefix(url: string): string {
  return url.replace(/^data:[^,]*,/, '')
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result ?? ''))
    r.onerror = () => reject(r.error ?? new Error('Bild konnte nicht gelesen werden.'))
    r.readAsDataURL(file)
  })
}

function loadImg(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Bild konnte nicht dekodiert werden.'))
    img.src = url
  })
}

/**
 * Bereitet ein vom Handy gewaehltes Bild fuer den Upload zum PC vor:
 * grosse Handy-Fotos (> 1600 px) werden lokal per Canvas verkleinert, damit der Upload ueber WLAN/VPN blitzschnell bleibt.
 */
export async function prepareMobileImage(file: File, maxDim = MAX_MOBILE_IMAGE_DIM): Promise<PreparedImage> {
  const rawUrl = await readAsDataUrl(file)
  const rawName = file.name?.trim() || 'bild.jpg'
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { name: rawName, base64: stripDataUrlPrefix(rawUrl), previewUrl: rawUrl }
  }
  try {
    const img = await loadImg(rawUrl)
    const w = img.naturalWidth || img.width
    const h = img.naturalHeight || img.height
    if (!w || !h || (w <= maxDim && h <= maxDim && rawUrl.length < 1_800_000)) {
      return { name: rawName, base64: stripDataUrlPrefix(rawUrl), previewUrl: rawUrl }
    }
    const scale = Math.min(1, maxDim / Math.max(w, h))
    const tw = Math.max(1, Math.round(w * scale))
    const th = Math.max(1, Math.round(h * scale))
    const canvas = document.createElement('canvas')
    canvas.width = tw
    canvas.height = th
    const ctx = canvas.getContext('2d')
    if (!ctx) return { name: rawName, base64: stripDataUrlPrefix(rawUrl), previewUrl: rawUrl }
    ctx.drawImage(img, 0, 0, tw, th)
    const isPng = /image\/png/i.test(file.type) || /\.png$/i.test(rawName)
    const outUrl = isPng && tw * th <= 1_200_000 ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.86)
    const outName = outUrl.startsWith('data:image/jpeg') ? rawName.replace(/\.[^.]+$/, '') + '.jpg' : rawName
    return { name: outName, base64: stripDataUrlPrefix(outUrl), previewUrl: outUrl }
  } catch {
    return { name: rawName, base64: stripDataUrlPrefix(rawUrl), previewUrl: rawUrl }
  }
}
