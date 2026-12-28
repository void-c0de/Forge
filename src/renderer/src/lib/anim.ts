// Bewegung an/aus: Einstellung „Animationen“ und prefers-reduced-motion. Uebergaenge selbst macht nur noch CSS (Deckkraft, 150 ms).
import { useSyncExternalStore } from 'react'
import { useStore } from '../state/store'
import { mq } from './bewegung'

export { animOn } from './bewegung'

export function useAnimEnabled(): boolean {
  const on = useStore((s) => s.settings.ui.animations)
  const reduced = useSyncExternalStore(
    (f) => { const m = mq(); m?.addEventListener('change', f); return () => m?.removeEventListener('change', f) },
    () => mq()?.matches ?? false,
    () => false
  )
  return on && !reduced
}
