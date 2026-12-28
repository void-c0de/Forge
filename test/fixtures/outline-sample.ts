// Beispiel fuer den Umriss

export interface Foo {
  a: number
}

export function bar(a: number): number {
  if (a > 1) {
    return a
  }
  return 0
}

const helper = (s: string) => s.trim()

export class Baz {
  run(n: number): void {
    console.log(n)
  }
}
