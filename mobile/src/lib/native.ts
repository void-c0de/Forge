// Native Helfer (Capacitor). Im Browser/Mock-Modus fallen alle Aufrufe still weg.
import { Capacitor, registerPlugin } from '@capacitor/core'
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics'
import { LocalNotifications } from '@capacitor/local-notifications'
import { App } from '@capacitor/app'
import { StatusBar, Style } from '@capacitor/status-bar'

interface ForgeKeepAliveApi {
  start(o: { title?: string; body?: string }): Promise<{ ok: boolean }>
  stop(): Promise<{ ok: boolean }>
}

const KeepAlive = registerPlugin<ForgeKeepAliveApi>('ForgeKeepAlive')

export const ALERTS_CHANNEL_ID = 'forge_alerts'
export const isNative = (): boolean => Capacitor.isNativePlatform()

let foreground = true
const rueckkehr = new Set<() => void>()
/** App wieder vorn (nach den Android-Einstellungen, einer anderen App). Rueckgabe: abbestellen. */
export function beiRueckkehr(f: () => void): () => void { rueckkehr.add(f); return () => { rueckkehr.delete(f) } }

export async function initNative(
  onResume: () => void,
  onBack: () => boolean,
  onOpenSession?: (sessionId: string) => void,
  onHide?: () => void
): Promise<void> {
  const vorn = (): void => { onResume(); rueckkehr.forEach((f) => f()) }
  document.addEventListener('visibilitychange', () => { foreground = document.visibilityState === 'visible'; if (foreground) vorn(); else onHide?.() })
  if (!isNative()) return
  try {
    await App.addListener('appStateChange', ({ isActive }) => { foreground = isActive; if (isActive) vorn(); else onHide?.() })
    await App.addListener('backButton', () => { if (!onBack()) void App.minimizeApp() })
  } catch { /* egal */ }
  try {
    const p = await LocalNotifications.checkPermissions()
    if (p.display !== 'granted') await LocalNotifications.requestPermissions()
    // Welle 65: Kanal mit hoher Prioritaet (Ton + Vibration + Heads-Up-Banner)
    await LocalNotifications.createChannel({
      id: ALERTS_CHANNEL_ID,
      name: 'Forge Benachrichtigungen',
      description: 'Fragen, Erlaubnis, Antworten und fertige Aufträge von Forge',
      importance: 4,
      visibility: 1,
      vibration: true
    })
    if (onOpenSession) {
      await LocalNotifications.addListener('localNotificationActionPerformed', (ev) => {
        const sid = ev.notification?.extra?.sessionId
        if (typeof sid === 'string' && sid) onOpenSession(sid)
      })
    }
  } catch { /* egal */ }
}

/** Laesst Android Mitteilungen von Forge zu? Im Browser gibt es keine, dort steht auch kein Hinweis. */
export async function mitteilungenErlaubt(): Promise<boolean> {
  if (!isNative()) return true
  try { return (await LocalNotifications.checkPermissions()).display === 'granted' } catch { return true }
}

let keepAliveActive = false
/** Welle 65: Haelt die Verbindung ueber einen leisen Foreground-Service nur waehrend aktiver Auftraege wach. */
export async function setKeepAlive(active: boolean, title?: string, body?: string): Promise<void> {
  if (!isNative()) return
  if (!active && !keepAliveActive) return
  keepAliveActive = active
  try {
    if (active) await KeepAlive.start({ title: title ?? 'Forge arbeitet …', body: body ?? 'Verbindung zum PC aktiv für Benachrichtigungen' })
    else await KeepAlive.stop()
  } catch { /* egal */ }
}

export async function tap(strong = false): Promise<void> {
  if (!isNative()) return
  try { await Haptics.impact({ style: strong ? ImpactStyle.Medium : ImpactStyle.Light }) } catch { /* egal */ }
}

export async function buzz(kind: 'success' | 'warning' | 'error'): Promise<void> {
  if (!isNative()) { try { navigator.vibrate?.(kind === 'success' ? 60 : [80, 60, 80]) } catch { /* egal */ } return }
  try {
    await Haptics.notification({ type: kind === 'success' ? NotificationType.Success : kind === 'warning' ? NotificationType.Warning : NotificationType.Error })
  } catch { /* egal */ }
}

interface ForgeSystemApi { unten(o: { farbe: string; hell: boolean }): Promise<void>; teilen(o: { titel: string; text: string }): Promise<void> }
const System = registerPlugin<ForgeSystemApi>('ForgeSystem')
/** Statusleiste oben und Navigationsleiste unten in den Farben der App (hell = dunkle Zeichen darauf). */
export async function leistenFarbe(oben: string, unten: string, hell: boolean): Promise<void> {
  if (!isNative()) return
  try { await StatusBar.setStyle({ style: hell ? Style.Light : Style.Dark }); await StatusBar.setBackgroundColor({ color: oben }) } catch { /* aeltere Geraete */ }
  try { await System.unten({ farbe: unten, hell }) } catch { /* aeltere Geraete */ }
}
/** Teilen-Fenster von Android; ausserhalb der App das des Browsers, sonst in die Zwischenablage. */
export async function teilen(titel: string, text: string): Promise<'geteilt' | 'kopiert' | 'ab'> {
  if (isNative()) { try { await System.teilen({ titel, text }); return 'geteilt' } catch { /* aelteres Geraet */ } }
  try { if (navigator.share) { await navigator.share({ title: titel, text }); return 'geteilt' } } catch { return 'ab' }
  try { await navigator.clipboard.writeText(text); return 'kopiert' } catch { return 'ab' }
}
/** Ganz kurzes Ticken (Pille, Wischen, Auswahl). */
export function ticken(stark = false): void {
  if (isNative()) { void Haptics.impact({ style: stark ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => undefined); return }
  try { navigator.vibrate?.(stark ? 14 : 7) } catch { /* egal */ }
}

let notifId = 1
/**
 * Lokale Push-Benachrichtigung (Welle 65: mit Kanal, Vibration und Tap-to-Open).
 * Feuert im Hintergrund oder bei force=true (z. B. wenn ein ANDERER Chat im Vordergrund etwas meldet).
 */
export async function notify(
  title: string,
  body: string,
  opts: { sessionId?: string; force?: boolean } = {}
): Promise<void> {
  if ((foreground && !opts.force) || !isNative()) return
  try {
    await LocalNotifications.schedule({
      notifications: [{
        id: notifId++,
        title,
        body,
        channelId: ALERTS_CHANNEL_ID,
        smallIcon: 'ic_stat_forge',
        iconColor: '#c2461c',
        ...(opts.sessionId ? { extra: { sessionId: opts.sessionId } } : {})
      }]
    })
  } catch { /* egal */ }
}

export const reducedMotion = (): boolean =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
