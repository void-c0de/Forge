import type { Plugin } from 'vite'
export function paketOrdner(id: string): string | null
export function lizenzText(ordner: string[]): string
export default function lizenzen(): Plugin
