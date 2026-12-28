// Pruefbefehl der Aufgabe kernel_multi: main.cpp mit g++ bauen und ausfuehren; Exit-Code 0 = gruen.
// BENCH_PROJ = Projektordner, BENCH_GXX = g++ (Standard: g++ bzw. C:\mingw64\bin\g++.exe).
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
const proj = process.env.BENCH_PROJ
const gxx = process.env.BENCH_GXX || (process.platform === 'win32' ? 'C:\\mingw64\\bin\\g++.exe' : 'g++')
if (!proj || !existsSync(join(proj, 'main.cpp'))) { console.error('FEHLT main.cpp - Datei muss im Projektordner angelegt werden'); process.exit(1) }
const exe = join(proj, process.platform === 'win32' ? 'kernel_sim.exe' : 'kernel_sim')
const b = spawnSync(gxx, ['-std=c++17', '-Wall', '-Wextra', '-I', proj, join(proj, 'main.cpp'), '-o', exe], { encoding: 'utf8' })
if (b.status !== 0) { console.error('BUILD FEHLER:\n' + (b.stderr || b.stdout).slice(0, 6000)); process.exit(1) }
if ((b.stderr || '').trim()) console.log('Warnungen:\n' + b.stderr.slice(0, 2000))
const r = spawnSync(exe, [], { encoding: 'utf8', timeout: 10000 })
process.stdout.write((r.stdout || '').slice(0, 6000))
if (r.status !== 0) { console.error(`PROGRAMM-EXIT ${r.status} (erwartet 0)` + (r.stderr ? '\n' + r.stderr.slice(0, 2000) : '')); process.exit(1) }
console.log('Build + Lauf ok')
