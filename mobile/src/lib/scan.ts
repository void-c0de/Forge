// QR-Code scannen (ML Kit, nur in der Android-App). Gibt den gelesenen Text zurueck oder null.
import { isNative } from './native'

export async function scanQr(): Promise<string | null> {
  if (!isNative()) throw new Error('Scannen geht nur in der Android-App – füge den Link unten ein.')
  const { BarcodeScanner, BarcodeFormat } = await import('@capacitor-mlkit/barcode-scanning')
  const sup = await BarcodeScanner.isSupported()
  if (!sup.supported) throw new Error('Dieses Gerät unterstützt das Scannen nicht.')
  const perm = await BarcodeScanner.requestPermissions()
  if (perm.camera !== 'granted' && perm.camera !== 'limited') throw new Error('Forge darf die Kamera nicht benutzen. Erlaube sie in den Android-Einstellungen bei Forge, oder nimm auf der Seite „Verbinden“ den Punkt „Link einfügen“.')
  try {
    const avail = await BarcodeScanner.isGoogleBarcodeScannerModuleAvailable()
    if (!avail.available) await BarcodeScanner.installGoogleBarcodeScannerModule()
  } catch { /* aeltere Geraete: weiter versuchen */ }
  const { barcodes } = await BarcodeScanner.scan({ formats: [BarcodeFormat.QrCode] })
  return barcodes[0]?.rawValue ?? null
}
