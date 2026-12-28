/** Woraus die Kennung gerechnet wird: ein Ordner oder der Stand eines Commits. */
export interface HuelleQuelle { liste(): string[]; lies(p: string): Uint8Array }
export function ausOrdner(dir: string): HuelleQuelle
export function ausGit(commit: string, cwd: string): HuelleQuelle
export function huelleKennung(quelle: HuelleQuelle): string
