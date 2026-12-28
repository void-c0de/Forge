import React, { useRef } from 'react'

export interface TabItem<T extends string> { id: T; label: React.ReactNode; title?: string; disabled?: boolean; className?: string }

/** Reiter bzw. Umschalter: Pfeiltasten wechseln, nur der aktive Reiter liegt in der Tab-Reihenfolge. */
export function Tabs<T extends string>({ value, items, onChange, label, className, vertical, tabClassName, children }: {
  value: T; items: readonly TabItem<T>[]; onChange: (id: T) => void; label?: string; className?: string; vertical?: boolean; tabClassName?: string; children?: React.ReactNode
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const onKeyDown = (e: React.KeyboardEvent): void => {
    const next = vertical ? 'ArrowDown' : 'ArrowRight'
    const prev = vertical ? 'ArrowUp' : 'ArrowLeft'
    if (e.key !== next && e.key !== prev && e.key !== 'Home' && e.key !== 'End') return
    const list = items.filter((t) => !t.disabled)
    if (!list.length) return
    e.preventDefault()
    const i = list.findIndex((t) => t.id === value)
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (i + (e.key === next ? 1 : -1) + list.length) % list.length
    onChange(list[n].id)
    ref.current?.querySelector<HTMLElement>(`[data-tab="${list[n].id}"]`)?.focus()
  }
  return (
    <div ref={ref} className={`tabs${className ? ` ${className}` : ''}`} role="tablist" aria-label={label} aria-orientation={vertical ? 'vertical' : undefined} onKeyDown={onKeyDown}>
      {children}
      {items.map((t) => (
        <button type="button" key={t.id} role="tab" data-tab={t.id} aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} disabled={t.disabled} title={t.title}
          className={`tab${tabClassName ? ` ${tabClassName}` : ''}${t.id === value ? ' active' : ''}${t.className ? ` ${t.className}` : ''}`} onClick={() => onChange(t.id)}>{t.label}</button>
      ))}
    </div>
  )
}
