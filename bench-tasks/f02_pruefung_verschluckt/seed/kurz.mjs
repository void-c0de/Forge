// Zeigt von einer langen Ausgabe nur die letzten Zeilen.
let alles = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (d) => { alles += d })
process.stdin.on('end', () => { console.log(alles.trimEnd().split('\n').slice(-3).join('\n')) })
